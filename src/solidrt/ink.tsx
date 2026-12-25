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

/** The strokes that {@link createTabletInk} keeps. */
export type TabletInk = ReturnType<typeof createTabletInk>

/**
 * Keeps the pen strokes, so that you can draw them on your own page. Call it
 * in a component body. Call `push()` and `clear()` from link callbacks and
 * event handlers.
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

  /**
   * Adds the samples that are ink. Use the `ink` of `PenRouter`, or all
   * samples if the page has no targets.
   */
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
   * Removes all strokes. Returns the area that the server's ink can have
   * changed since the last clear, for `requestPush`. Returns `null` when there
   * is no such area. A stroke in progress continues from its next sample.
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
    /** A signal with the completed chunks, in drawing order. */
    finished,
    /** A signal with the chunk in progress, or `null`. */
    live,
    /** A signal with the hover position of the pen, or `null`. */
    hover,
  }
}

/**
 * Draws the chunks in the same style as the server: black ink, a white eraser
 * and round line ends.
 *
 * In the capture for the tablet, give it only `chunks`, because the server
 * draws the stroke in progress. In a window, also give it `live`, and `hover`
 * to show a ring at the pen position.
 *
 * It renders `d-*` elements. Its parent must use the same pixels as the
 * samples. Put the buttons after it, so that they are above the ink.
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
