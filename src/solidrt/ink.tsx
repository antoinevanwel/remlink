// The app's copy of the pen's ink. The server draws the pen's strokes on
// the tablet itself (remlink/link's setInk); an app that keeps them has to
// draw the same strokes on its own page, or its next push wipes them.
//
// createTabletInk keeps them, as signals, and the area they touched;
// Strokes draws them as the server does. An app with a store of its own
// uses Strokes alone.
//
// Both work in the pixels of the samples they are given: the tablet's, or
// the viewer's when the app turns the samples (penToViewer) before it
// routes them, which are the pixels a mirror's capture is laid out in.

import { createSignal, For, Show } from "solid-js"
import type { PenSample, Rect } from "../protocol.ts"
import { union } from "../rect.ts"
import { ERASER_WIDTH, inkBox, StrokeBuilder, type Chunk, type Hover } from "../strokes.ts"

export type TabletInk = ReturnType<typeof createTabletInk>

/**
 * The strokes of the pen samples pushed to it. Call it in a component body;
 * push() and clear() are for link callbacks and event handlers.
 */
export function createTabletInk() {
  let builder = new StrokeBuilder()
  let [finished, setFinished] = createSignal<Chunk[]>([])
  let [live, setLive] = createSignal<Chunk | null>(null)
  let [hover, setHover] = createSignal<Hover | null>(null)
  let touched: Rect | null = null
  // The box of the last sample while the pen is down: the server's next
  // segment starts there, also after a clear.
  let last: Rect | null = null

  /** Takes the samples that are ink: PenRouter's `ink`, or all of them on a page without targets. */
  function push(samples: PenSample[]) {
    if (!samples.length) return
    for (let s of samples) {
      if (s.touching) {
        let box = inkBox(s.x, s.y)
        touched = union(union(touched, last), box)
        last = box
      } else last = null
    }
    let update = builder.push(samples)
    if (update.finished.length) setFinished(chunks => [...chunks, ...update.finished])
    setLive(update.live)
    setHover(update.hover)
  }

  /**
   * Forgets every stroke, and returns the area the server's ink may have
   * changed since the last clear, for the mirror's requestPush: null when
   * there is none. A stroke in progress goes on from its next sample.
   */
  function clear(): Rect | null {
    let area = touched
    touched = null
    builder.reset()
    setFinished([])
    setLive(null)
    return area
  }

  return {
    push,
    clear,
    /** The strokes so far, in drawing order, but for the chunk still being drawn. */
    finished,
    /** The chunk being drawn, or null. */
    live,
    /** Where the pen hovers, or null. */
    hover,
  }
}

/**
 * Pen strokes drawn as the server draws them: black, the eraser's white,
 * round caps. The tablet's copy gets the finished `chunks` alone, since the
 * server draws the stroke in progress there; a window gives it `live`, and
 * `hover` for a ring where the pen is. It renders d-* elements, so it goes
 * under any parent whose pixels are the samples'. What comes after it lies
 * over the ink: the page's buttons, which the server's ink is kept off.
 */
export function Strokes(props: { chunks: Chunk[]; live?: Chunk | null; hover?: Hover | null }) {
  return (
    <>
      {/* Changes only when a chunk ends: its recording is kept in between. */}
      <d-view repaintBoundary={true}>
        <For each={props.chunks}>{chunk => <Stroke chunk={chunk} />}</For>
      </d-view>
      <Show when={props.live}>{chunk => <Stroke chunk={chunk()} />}</Show>
      <Show when={props.hover}>{hover => <Cursor hover={hover()} />}</Show>
    </>
  )
}

function Stroke(props: { chunk: Chunk }) {
  return (
    <d-line
      points={props.chunk.points}
      strokeWidth={props.chunk.width}
      color={props.chunk.eraser ? "#ffffff" : "#000000"}
      strokeCap="round"
      strokeJoin="round"
    />
  )
}

function Cursor(props: { hover: Hover }) {
  let size = () => (props.hover.eraser ? ERASER_WIDTH : ERASER_WIDTH / 2)
  return (
    <d-oval
      x={props.hover.x - size() / 2}
      y={props.hover.y - size() / 2}
      w={size()}
      h={size()}
      drawStyle="stroke"
      strokeWidth={2}
      color="#8a8a8a"
    />
  )
}
