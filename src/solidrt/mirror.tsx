// The tablet's copy of a SolidRT subtree: captured off-screen at the
// tablet's pixels by a snapshot view, its gray packed on the GPU (gray.ts),
// and pushed to the tablet by dirty rect. Pushes are serialized, and
// coalesced while one is in flight; each packs and sends only its rect.
//
// The subtree is laid out as the viewer holds the tablet: in the viewer's
// pixels (remlink/orientation), and turned into the tablet's in the pack
// pass. Pen, touch and targets turned with the same functions line up with
// it. The mirror owns a region of that screen, by default all of it, and
// sends no pixel outside it: only the region is captured and packed, and
// every push is clipped to it, so the rest of the screen is the app's to
// draw (a video beside a bar of controls).
//
// The orientation and the region are the mirror's layout. A rect asked for
// is a rect of the layout in force; when the layout changes, what was asked
// for under the old one is dropped, a push of it in flight too, and the app
// pushes "all" for the new one. At a HELLO, a fresh server's blank screen,
// the mirror pushes "all" itself.
//
// Call createTabletMirror() in a component body (it creates signals and GPU
// resources owned there, and stops with it), mount its <Capture> once,
// anywhere inside the window, and call requestPush() from event handlers,
// effects and link callbacks.

import { createEffect, createMemo, createSignal, flush, onCleanup, untrack } from "solid-js"
import { displayScale, snapshotTexture, type Element } from "@solidrt/core"
import { createShaderTexture, glsl, setTargetParams, setTargetSize } from "@solidrt/core/gpu"
import type { Link } from "../link.ts"
import { rectToTablet, viewerSize, type Orientation } from "../orientation.ts"
import { ENCODING, WAVEFORM, type Rect, type Waveform } from "../protocol.ts"
import { clip, union } from "../rect.ts"
import { grayParams, grayShader, graySize, readGrayZlib } from "./gray.ts"

// A pixel of the tablet's screen, at its center, is (h - y, x) of the
// viewer's turned (toViewer); the capture holds uRegion of the viewer's
// screen (x, y, w, h).
const MIRROR_GRAY = glsl`
uniform sampler2D uCapture;
uniform vec2 uTablet;
uniform float uLandscape;
uniform vec4 uRegion;

float grayAt(ivec2 p) {
  vec2 c = vec2(p) + 0.5;
  vec2 v = uLandscape > 0.5 ? vec2(uTablet.y - c.y, c.x) : c;
  vec4 s = texture(uCapture, (v - uRegion.xy) / uRegion.zw);
  return clamp(dot(s.rgb, vec3(0.299, 0.587, 0.114)) + (1.0 - s.a), 0.0, 1.0);
}
`

/** The options of {@link createTabletMirror}. */
export type TabletMirrorOptions = {
  /**
   * The link to the tablet: a `TabletLink` or a plain `Link`. A plain `Link`
   * has no `hellos`, so the mirror does not see new connections. Your app must
   * then push `"all"` after each connection.
   */
  link: Pick<Link, "isConnected" | "sendImage"> & { hellos?: () => number }
  /** The width of the tablet's screen in its own pixels. */
  width: number
  /** The height of the tablet's screen in its own pixels. */
  height: number
  /**
   * How the viewer holds the tablet. The default is `"portrait"`. The page has
   * the size `viewerSize(orientation, width, height)`, and `requestPush` takes
   * rectangles in those pixels. If you give a function, the mirror follows its
   * signals. When the orientation changes, push `"all"`.
   */
  orientation?: Orientation | (() => Orientation)
  /**
   * The part of the screen that the mirror uses, in the viewer's pixels. The
   * default is the full screen. The mirror does not send pixels outside the
   * region. The page still has the size of the full screen, but only the part
   * in the region is visible. If you give a function, the mirror follows its
   * signals. When the region changes, push `"all"`.
   */
  region?: Rect | (() => Rect)
  /**
   * How the tablet refreshes a push. The default is `WAVEFORM.AUTO`, in grays.
   * `WAVEFORM.MONO` is fast, but shows only black and white. Use it for a page
   * that has no grays.
   */
  waveform?: Waveform
  /**
   * Pushes `"all"` after each connection, and at the mount if the link is
   * already up. The default is `true`. It needs a link with `hellos`. Set it
   * to `false` if your app must draw something else first.
   */
  pushOnHello?: boolean
}

/** The mirror that {@link createTabletMirror} makes. */
export type TabletMirror = ReturnType<typeof createTabletMirror>

/** `r` snapped out to whole pixels and clipped to `to`; null when nothing of it is in `to`. */
function clipTo(r: Rect, to: Rect): Rect | null {
  let c = clip({ x: r.x - to.x, y: r.y - to.y, w: r.w, h: r.h }, to.w, to.h)
  return c && { x: c.x + to.x, y: c.y + to.y, w: c.w, h: c.h }
}

/**
 * Shows a part of the component tree on the tablet. Put that part in `<mirror.Capture>`.
 * When it changes, call `requestPush` with the area that changed.
 */
export function createTabletMirror(options: TabletMirrorOptions) {
  let { link, width, height } = options
  let waveform = options.waveform ?? WAVEFORM.AUTO
  let orientationOption = options.orientation
  let orientation = typeof orientationOption === "function" ? orientationOption : () => orientationOption ?? "portrait"
  let regionOption = options.region
  let region = typeof regionOption === "function" ? regionOption : () => regionOption
  // The layout: the orientation, the viewer's screen, and the region on it
  // (null when none of it is on the screen).
  let layout = createMemo(() => {
    let o = orientation()
    let viewer = viewerSize(o, width, height)
    let r = region()
    return { orientation: o, viewer, region: r ? clipTo(r, { x: 0, y: 0, w: viewer.width, h: viewer.height }) : { x: 0, y: 0, w: viewer.width, h: viewer.height } }
  })
  let [captureNode, setCaptureNode] = createSignal<{ id: number }>()
  // One pack target while the capture is mounted, sized to each push's rect.
  let packTarget = createMemo(() => {
    let node = captureNode()
    if (!node) return undefined
    return createShaderTexture(
      grayShader(MIRROR_GRAY),
      1,
      1,
      { ...grayParams({ x: 0, y: 0, w: 4, h: 1 }), uTablet: [width, height], uLandscape: 0, uRegion: [0, 0, 1, 1] },
      { textures: { uCapture: snapshotTexture(node) }, filter: "nearest", label: "tablet-mirror" },
    )
  })

  let pushing = false
  let disposed = false
  // What is asked for: the whole region, and a rect of the viewer's pixels.
  let all = false
  let dirty: Rect | null = null
  // Counts the layout's changes: a push begun under another count is stale.
  let epoch = 0
  let idleWaiters: (() => void)[] = []

  let layoutKey = (l: ReturnType<typeof layout>) => `${l.orientation} ${l.region ? `${l.region.x},${l.region.y},${l.region.w},${l.region.h}` : "-"}`
  let lastKey: string | undefined
  createEffect(
    () => layoutKey(layout()),
    key => {
      if (lastKey !== undefined && key !== lastKey) {
        epoch++
        dirty = null
      }
      lastKey = key
    },
  )

  onCleanup(() => {
    disposed = true
    all = false
    dirty = null
  })

  /*
   * Sends `area` of the capture to the tablet, once it is drawn: a rect in
   * the viewer's pixels, clipped to the region, "all" for the whole region,
   * null for nothing. A push the link drops keeps its area for the next
   * one. Nothing is sent while the link is down; the fresh server after it
   * gets "all" (pushOnHello). A rect is of the layout in force: after a turn or a move of the region, push
   * "all", and what was asked for before it is dropped.
   */
  function requestPush(area: Rect | "all" | null) {
    if (disposed || !area) return
    if (area === "all") all = true
    else dirty = union(dirty, area)
    if (!pushing) drainPushes()
  }

  /*
   * Resolves once no push is in flight: what was asked for has gone out,
   * or waits for what it lacks (the link, the capture's mount, the next
   * request after a failed push). For an app that draws after the mirror,
   * and for tests.
   */
  function idle(): Promise<void> {
    if (!pushing) return Promise.resolve()
    return new Promise(resolve => idleWaiters.push(resolve))
  }

  // Requests made before the capture mounted are sent once it has.
  createEffect(packTarget, target => {
    if (target && (all || dirty) && !pushing) drainPushes()
  })

  // A fresh server starts on a blank screen. The effect runs with the
  // "connected" status in, which the push checks.
  if (options.pushOnHello !== false) {
    createEffect(
      () => link.hellos?.() ?? 0,
      n => {
        if (n > 0) requestPush("all")
      },
    )
  }

  /** Whether the layout has changed since `since`, with what the app wrote so far landed. */
  function stale(since: number) {
    flush()
    return epoch !== since
  }

  // Its reads are untracked: it runs from handlers and effects alike, and
  // reads what is there now.
  async function drainPushes() {
    pushing = true
    // The push in flight: kept if the link drops it, under the same layout.
    let inFlight: { area: Rect; epoch: number } | null = null
    try {
      for (;;) {
        // Out of the caller first: called from an effect (a push at HELLO),
        // flush() would do nothing there. Then what the app wrote lands,
        // the layout with it.
        await Promise.resolve()
        if (disposed) return
        flush()
        if (!(all || dirty) || !untrack(() => link.isConnected())) break
        let target = untrack(packTarget)
        if (!target) break
        let { orientation: o, region: r } = untrack(layout)
        let area = r && (all ? r : clipTo(dirty!, r))
        all = false
        dirty = null
        if (!r || !area) continue
        let since = epoch
        inFlight = { area, epoch: since }
        let rect = rectToTablet(o, area, width, height)
        let size = graySize(rect)
        setTargetSize(target, size.width, size.height)
        setTargetParams(target, { ...grayParams(rect), uLandscape: o === "landscape" ? 1 : 0, uRegion: [r.x, r.y, r.w, r.h] })
        // The snapshot re-rasterizes at the next paint, the pack pass after it.
        for (let i = 0; i < 2; i++) await new Promise(f => requestAnimationFrame(f))
        if (disposed) return
        if (stale(since)) {
          inFlight = null
          continue
        }
        let zlib = await readGrayZlib(target, rect)
        if (disposed) return
        if (stale(since)) {
          inFlight = null
          continue
        }
        // Not drawn: over, unless all was asked for meanwhile, as at the
        // HELLO of a server that came up before the old one had gone.
        if (!(await link.sendImage(rect, zlib, ENCODING.ZLIB, waveform)) && !all) break
        inFlight = null
      }
    } catch (e) {
      if (!disposed) console.error(`remlink: updating the tablet failed: ${e instanceof Error ? e.message : e}`)
    } finally {
      // Not drawn, or failed: the area stays asked for, unless the layout
      // it was of is gone.
      if (inFlight && !disposed && inFlight.epoch === epoch) dirty = union(dirty, inFlight.area)
      pushing = false
      let waiters = idleWaiters
      idleWaiters = []
      for (let w of waiters) w()
    }
  }

  /*
   * The subtree the tablet gets, laid out on the viewer's screen (a
   * designSize view of viewerSize(...)) and captured where the region is. A
   * LAYOUT component: it renders laid-out views, so it goes under a
   * laid-out parent, never in a d-* subtree. Inside the window, clipped to
   * a pixel and transparent: a snapshot boundary placed off the window is
   * never painted, so it never rasterizes. Where nothing in it paints, the
   * tablet gets white paper.
   */
  function Capture(props: { children: Element }) {
    let r = () => layout().region ?? { x: 0, y: 0, w: 1, h: 1 }
    return (
      <view position="absolute" left={0} top={0} width={1} height={1} overflow="hidden" opacity={0} pointerEvents="none">
        <view
          position="absolute"
          left={0}
          top={0}
          width={r().w / displayScale()}
          height={r().h / displayScale()}
          designSize={[r().w, r().h]}
          overflow="hidden"
          repaintBoundary="snapshot"
          ref={setCaptureNode}
        >
          <view position="absolute" left={-r().x} top={-r().y} width={layout().viewer.width} height={layout().viewer.height}>
            {props.children}
          </view>
        </view>
      </view>
    )
  }

  return {
    /**
     * Sends an area to the tablet: a rectangle in the viewer's pixels, or
     * "all". If the link drops, the mirror keeps the area for the next push.
     * When the orientation or the region changes, push "all" again.
     */
    requestPush,
    /** Waits until no push is in progress. Use it to draw after the mirror. */
    idle,
    /**
     * The component that contains the page. Mount it one time, below a parent
     * with layout such as `<view>`. Areas without content are white.
     */
    Capture,
  }
}
