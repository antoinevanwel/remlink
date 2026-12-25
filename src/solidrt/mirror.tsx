// The tablet's copy of a SolidRT subtree: captured off-screen at the
// tablet's pixels by a snapshot view, its gray packed on the GPU (gray.ts),
// and pushed to the tablet by dirty rect. Pushes are serialized, and
// coalesced while one is in flight; each packs and sends only its rect.
//
// The subtree is laid out as the viewer holds the tablet: in the viewer's
// pixels (remlink/orientation), and turned into the tablet's in the pack
// pass. Pen, touch and targets turned with the same functions line up with
// it.
//
// Call createTabletMirror() in a component body (it creates signals and GPU
// resources owned there), mount its <Capture> once, anywhere inside the
// window, and call requestPush() from event handlers, effects and link
// callbacks.

import { createEffect, createMemo, createSignal, flush, untrack } from "solid-js"
import { displayScale, snapshotTexture, type Element } from "@solidrt/core"
import { createShaderTexture, glsl, setTargetParams, setTargetSize } from "@solidrt/core/gpu"
import type { Link } from "../link.ts"
import { rectToTablet, viewerSize, type Orientation } from "../orientation.ts"
import { WAVEFORM, type Rect, type Waveform } from "../protocol.ts"
import { clip, union } from "../rect.ts"
import { grayParams, grayShader, graySize, sendGrayTexture } from "./gray.ts"

// A pixel of the tablet's screen, at its center, is (h - y, x) of the
// viewer's turned (toViewer), where the capture is sampled.
const MIRROR_GRAY = glsl`
uniform sampler2D uCapture;
uniform vec2 uTablet;
uniform float uLandscape;

float grayAt(ivec2 p) {
  vec2 c = vec2(p) + 0.5;
  vec2 v = uLandscape > 0.5 ? vec2(uTablet.y - c.y, c.x) : c;
  vec2 size = uLandscape > 0.5 ? uTablet.yx : uTablet;
  vec4 s = texture(uCapture, v / size);
  return clamp(dot(s.rgb, vec3(0.299, 0.587, 0.114)) + (1.0 - s.a), 0.0, 1.0);
}
`

export type TabletMirrorOptions = {
  /** Where the pushes go: a TabletLink, or any Link. */
  link: Pick<Link, "isConnected" | "sendImage">
  /** The tablet's screen in its own pixels, HELLO's width x height. */
  width: number
  height: number
  /**
   * How the viewer holds the tablet (default "portrait"): the capture is
   * laid out in viewerSize(orientation, width, height), and requestPush
   * takes rects in those pixels. A function is read reactively: turned, the
   * capture is laid out again, and the app pushes it "all".
   */
  orientation?: Orientation | (() => Orientation)
  /**
   * How the tablet refreshes a push (default WAVEFORM.AUTO, in grays).
   * WAVEFORM.MONO is fast and shows black and white only: for a page of
   * pure black on white.
   */
  waveform?: Waveform
}

export type TabletMirror = ReturnType<typeof createTabletMirror>

export function createTabletMirror(options: TabletMirrorOptions) {
  let { link, width, height } = options
  let waveform = options.waveform ?? WAVEFORM.AUTO
  let given = options.orientation
  let orientation = typeof given === "function" ? given : () => given ?? "portrait"
  let viewer = createMemo(() => viewerSize(orientation(), width, height))
  let [captureNode, setCaptureNode] = createSignal<{ id: number }>()
  // One pack target while the capture is mounted, resized to each push's rect.
  let packTarget = createMemo(() => {
    let node = captureNode()
    if (!node) return undefined
    let screen = { x: 0, y: 0, w: width, h: height }
    let size = graySize(screen)
    return createShaderTexture(
      grayShader(MIRROR_GRAY),
      size.width,
      size.height,
      { ...grayParams(screen), uTablet: [width, height], uLandscape: 0 },
      { textures: { uCapture: snapshotTexture(node) }, filter: "nearest", label: "tablet-mirror" },
    )
  })

  let pushing = false
  // In the viewer's pixels.
  let dirty: Rect | null = null

  /**
   * Sends `area` of the capture to the tablet, once it is drawn: a rect in
   * the viewer's pixels, "all" for the whole screen, null for nothing. A
   * push the link drops keeps its area for the next one. Nothing is sent
   * while the link is down; a fresh server starts on a blank screen, so
   * push "all" at every HELLO (TabletLink.hellos).
   */
  function requestPush(area: Rect | "all" | null) {
    let v = untrack(viewer)
    let r = area === "all" ? { x: 0, y: 0, w: v.width, h: v.height } : area && clip(area, v.width, v.height)
    if (!r) return
    dirty = union(dirty, r)
    if (!pushing) drainPushes()
  }

  // Requests made before the capture mounted are sent once it has.
  createEffect(packTarget, target => {
    if (target && dirty && !pushing) drainPushes()
  })

  // Its reads are untracked: it runs from handlers and effects alike, and
  // reads what is there now.
  async function drainPushes() {
    pushing = true
    let area: Rect | null = null
    try {
      while (dirty && untrack(() => link.isConnected())) {
        let target = untrack(packTarget)
        if (!target) break
        let v = untrack(viewer)
        area = clip(dirty, v.width, v.height)
        dirty = null
        if (!area) continue
        let o = untrack(orientation)
        let rect = rectToTablet(o, area, width, height)
        let size = graySize(rect)
        setTargetSize(target, size.width, size.height)
        setTargetParams(target, { ...grayParams(rect), uLandscape: o === "landscape" ? 1 : 0 })
        await captured()
        let drawn = await sendGrayTexture(link, target, rect, waveform)
        if (!drawn) break
        area = null
      }
    } catch (e) {
      console.error(`remlink: updating the tablet failed: ${e instanceof Error ? e.message : e}`)
    } finally {
      // Not drawn, or failed: the area stays dirty for the next push.
      dirty = union(dirty, area)
      pushing = false
    }
  }

  /**
   * Resolves once the capture shows the latest state: it lands on flush,
   * and the snapshot re-rasterizes at the next paint, the pack pass after
   * it. The flush waits for the caller to return first: called from an
   * effect (a push at HELLO), flush() would do nothing there.
   */
  async function captured() {
    await Promise.resolve()
    flush()
    for (let i = 0; i < 2; i++) await new Promise(r => requestAnimationFrame(r))
  }

  /**
   * The subtree the tablet gets, laid out in the viewer's pixels (a
   * designSize view of viewerSize(...)). A LAYOUT component: it renders
   * laid-out views, so it goes under a laid-out parent, never in a d-*
   * subtree. Inside the window, clipped to a pixel and transparent: a
   * snapshot boundary placed off the window is never painted, so it never
   * rasterizes. Where nothing in it paints, the tablet gets white paper.
   */
  function Capture(props: { children: Element }) {
    return (
      <view position="absolute" left={0} top={0} width={1} height={1} overflow="hidden" opacity={0} pointerEvents="none">
        <view
          position="absolute"
          left={0}
          top={0}
          width={viewer().width / displayScale()}
          height={viewer().height / displayScale()}
          designSize={[viewer().width, viewer().height]}
          repaintBoundary="snapshot"
          ref={setCaptureNode}
        >
          {props.children}
        </view>
      </view>
    )
  }

  return { requestPush, Capture }
}
