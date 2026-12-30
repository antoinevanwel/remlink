// The app's copy of the pen's ink. The server draws the pen's strokes on
// the tablet itself (remlink/link's setInk); an app that keeps them has to
// draw the same strokes on its own page, or its next push wipes them.
//
// createTabletInk keeps them, as signals, with undo and redo, and the area
// they touched; Strokes draws them as the server does. An app with a store of its own
// uses Strokes alone.
//
// Both work in the pixels of the samples they are given: the tablet's, or
// the viewer's when the app turns the samples (penToViewer) before it
// routes them, which are the pixels a mirror's capture is laid out in.

import { createSignal, For, Show } from "solid-js"
import type { PenSample, Rect } from "../protocol.ts"
import { inRect, union } from "../rect.ts"
import { ERASER_WIDTH, inkBox, StrokeBuilder, type Chunk, type Hover } from "../strokes.ts"

/** The strokes that {@link createTabletInk} keeps. */
export type TabletInk = ReturnType<typeof createTabletInk>

/**
 * A whole stroke, pen-down to lift: the point where the pen went down, also
 * when a clear took the first part away, and the area the server's ink of it
 * can cover.
 */
type Stroke = { x: number; y: number; chunks: Chunk[]; area: Rect | null }

/** The area of all the strokes together. */
function areaOf(strokes: Stroke[]): Rect | null {
  return strokes.reduce<Rect | null>((area, s) => union(area, s.area), null)
}

/**
 * Keeps the pen strokes, so that you can draw them on your own page. Call it
 * in a component body. Call `push()`, `clear()`, `undo()` and `redo()`
 * from link callbacks and event handlers.
 */
export function createTabletInk() {
  let builder = new StrokeBuilder()
  let [finished, setFinished] = createSignal<Chunk[]>([])
  let [live, setLive] = createSignal<Chunk | null>(null)
  let [hover, setHover] = createSignal<Hover | null>(null)
  let [strokeArea, setStrokeArea] = createSignal<Rect | null>(null)
  let [canUndo, setCanUndo] = createSignal(false)
  let [canRedo, setCanRedo] = createSignal(false)
  let strokes: Stroke[] = []
  let undone: Stroke[] = []
  // The stroke in progress; null while the pen is up.
  let current: Stroke | null = null
  // The value of the signal `live`, which itself has it only after a flush.
  let liveChunk: Chunk | null = null
  let touched: Rect | null = null
  // The box of the last sample while the pen is down: the server's next
  // segment starts there, also after a clear.
  let last: Rect | null = null

  /** Brings the signals up to date with the strokes. */
  function show() {
    setFinished([...strokes, ...(current ? [current] : [])].flatMap(s => s.chunks))
    setCanUndo(strokes.length > 0)
    setCanRedo(undone.length > 0)
  }

  /**
   * Adds the samples that are ink. Use the `ink` of `PenRouter`, or all
   * samples if the page has no targets.
   */
  function push(samples: PenSample[]) {
    if (!samples.length) return
    let changed = false
    // The builder does not say where a stroke ends: it gets the samples up to
    // each lift apart.
    let from = 0
    let build = (to: number) => {
      let update = builder.push(samples.slice(from, to))
      from = to
      if (current && update.finished.length) {
        current.chunks.push(...update.finished)
        changed = true
      }
      liveChunk = update.live
      setLive(liveChunk)
      setHover(update.hover)
    }
    for (let [i, s] of samples.entries()) {
      if (s.touching) {
        let box = inkBox(s.x, s.y)
        current ??= { x: s.x, y: s.y, chunks: [], area: null }
        current.area = union(union(current.area, last), box)
        touched = union(union(touched, last), box)
        last = box
        continue
      }
      last = null
      if (!current) continue
      build(i + 1)
      // Without chunks after a clear, when the pen lifts where it was.
      if (current.chunks.length) {
        strokes.push(current)
        undone = []
      }
      current = null
    }
    if (from < samples.length) build(samples.length)
    if (changed) show()
    setStrokeArea(current?.area ?? null)
  }

  /** Makes the test for the strokes that `clear(which)` removes. */
  function selector(which: Rect | Rect[] | ((chunks: Chunk[]) => boolean)): (s: Stroke) => boolean {
    if (typeof which !== "function") {
      let rects = [which].flat()
      return s => rects.some(r => inRect(r, s.x, s.y))
    }
    return s => {
      let chunks = s === current && liveChunk ? [...s.chunks, liveChunk] : [...s.chunks]
      // Without chunks after a clear, until the pen's next sample.
      return chunks.length > 0 && which(chunks)
    }
  }

  /**
   * Removes all strokes, or only the strokes that `which` selects. The other
   * strokes keep their undo and redo.
   *
   * If `which` is a rectangle or a list of rectangles, removes the strokes that
   * start in it, also their parts outside it. If `which` is a function, removes
   * the strokes for which it returns `true`. Use a function if your page moves
   * the ink, for example when it scrolls.
   *
   * The function gets the chunks of one stroke, in drawing order. They are the
   * same objects as in `finished`. It also gets the strokes that `undo()`
   * removed, which are not in `finished`. For the stroke in progress, the last
   * chunk is the chunk in progress, which is not in `finished`. `clear()` calls
   * the function one time for each stroke that has chunks, before it removes a
   * stroke. Thus, if the function throws an error, nothing changes.
   *
   * Returns the area that the server's ink of the removed strokes can have
   * changed, for `requestPush`. It can be larger than the rectangles. Returns
   * `null` when there is no such area. A removed stroke that is in progress
   * continues from its next sample. You cannot undo a clear: the removed strokes
   * are not in `undo()` and `redo()`.
   */
  function clear(which?: Rect | Rect[] | ((chunks: Chunk[]) => boolean)): Rect | null {
    let all = [...strokes, ...undone, ...(current ? [current] : [])]
    // Selected before anything changes, and once: the function is the app's.
    let removed = new Set(which ? all.filter(selector(which)) : all)
    let removes = (s: Stroke) => removed.has(s)
    let keeps = (s: Stroke) => !removed.has(s)
    let cleared = which ? areaOf(all.filter(removes)) : touched
    touched = areaOf(all.filter(keeps))
    strokes = strokes.filter(keeps)
    undone = undone.filter(keeps)
    if (current && removes(current)) {
      // The pen is still down: what is left of the stroke starts at `last`,
      // which the next sample adds to its area.
      current = { ...current, chunks: [], area: null }
      builder.reset()
      liveChunk = null
      setLive(null)
    }
    show()
    return cleared
  }

  /**
   * Removes the last completed stroke, also if it is a stroke of the eraser.
   * Returns its area, for `requestPush`. Returns `null` when there is no
   * stroke to undo.
   */
  function undo(): Rect | null {
    let stroke = strokes.pop()
    if (!stroke) return null
    undone.push(stroke)
    show()
    return stroke.area
  }

  /**
   * Puts back the last stroke that `undo()` removed. Returns its area, for
   * `requestPush`. Returns `null` when there is no stroke to put back. When a
   * new stroke is complete, you cannot redo the older ones.
   */
  function redo(): Rect | null {
    let stroke = undone.pop()
    if (!stroke) return null
    strokes.push(stroke)
    show()
    return stroke.area
  }

  return {
    push,
    clear,
    undo,
    redo,
    /** A signal that is `true` when `undo()` can remove a stroke. */
    canUndo,
    /** A signal that is `true` when `redo()` can put back a stroke. */
    canRedo,
    /** A signal with the completed chunks, in drawing order. */
    finished,
    /** A signal with the chunk in progress, or `null`. */
    live,
    /** A signal with the hover position of the pen, or `null`. */
    hover,
    /**
     * A signal with the area of the stroke in progress, or `null` when the pen
     * is up. The mirror uses it, if you give the ink to its option `ink`.
     */
    strokeArea,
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
