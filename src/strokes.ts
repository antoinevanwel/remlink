/**
 * Makes lines from pen samples, with the same width as the server's ink.
 * @module
 */

// Turns pen samples into drawable ink.
//
// A stroke is split into chunks of constant width: a polyline is drawn at one
// width, and pressure changes the width along the stroke. A new chunk
// starts whenever the pressure-derived width moves to another whole pixel,
// sharing its first point with the previous chunk's last so there is no gap.

import type { PenSample, Rect } from "./protocol.ts"

/** A part of a stroke that has one width. A stroke can have many chunks, because the width changes with the pressure. */
export type Chunk = {
  /**
   * The points of the line, as a flat list `[x0, y0, x1, y1, ...]`. They are
   * in the pixels of the samples.
   */
  points: number[]
  /** The width of the line, in pixels. */
  width: number
  eraser: boolean
}

/** The position of a pen that is near the screen but not on it. */
export type Hover = { x: number; y: number; eraser: boolean }

/** The result of {@link StrokeBuilder.push}. */
export type PenUpdate = {
  /** The chunks that this batch completed, in drawing order. */
  finished: Chunk[]
  /**
   * The chunk in progress, or `null` when the pen is not on the screen. It is
   * a new copy each time.
   */
  live: Chunk | null
  /** The hover position of the pen, or `null` when the pen is on the screen or not near it. */
  hover: Hover | null
}

/**
 * The width of the eraser, in pixels. It is the same as `kEraserWidth` in
 * `device/src/InkCanvas.h`.
 */
export const ERASER_WIDTH = 24

/**
 * Returns the width of the server's ink in whole pixels, 2 to 6. The server
 * calculates it from `kInkMinWidth` and `kInkPressureWidth` in
 * `device/src/InkCanvas.h`.
 */
export function inkWidth(pressure: number): number {
  return Math.round(1.5 + 4.5 * pressure)
}

/**
 * The maximum distance from a pen sample to its ink, in pixels. It is half the
 * width of the eraser, which makes the widest stroke.
 *
 * To find the area of a line between two samples, take the smallest rectangle
 * around the samples. Make it larger by this distance on each side. Then round
 * it outward to whole pixels. You must round outward, because the ink can go
 * up to half a pixel further.
 */
export const MAX_INK_REACH = ERASER_WIDTH / 2

/**
 * Returns the area that the server's ink can change around a pen sample.
 *
 * To find the area of a stroke, use `union` on the boxes of all its samples
 * that touch the screen. Then use `clip` from `remlink/rect` to round the area
 * to whole pixels.
 */
export function inkBox(x: number, y: number): Rect {
  return { x: x - MAX_INK_REACH, y: y - MAX_INK_REACH, w: 2 * MAX_INK_REACH, h: 2 * MAX_INK_REACH }
}

/** Makes chunks from pen samples. */
export class StrokeBuilder {
  private current: Chunk | null = null

  /** Takes the next samples. Returns what changed. */
  push(samples: PenSample[]): PenUpdate {
    let finished: Chunk[] = []
    let hover: Hover | null = null
    for (let s of samples) {
      if (!s.touching) {
        if (this.current) {
          finished.push(this.current)
          this.current = null
        }
        hover = s.inRange ? { x: s.x, y: s.y, eraser: s.eraser } : null
        continue
      }
      hover = null
      let width = s.eraser ? ERASER_WIDTH : inkWidth(s.pressure)
      let c = this.current
      if (!c) {
        this.current = { points: [s.x, s.y], width, eraser: s.eraser }
      } else if (c.width !== width || c.eraser !== s.eraser) {
        let n = c.points.length
        let lastX = c.points[n - 2], lastY = c.points[n - 1]
        c.points.push(s.x, s.y)
        finished.push(c)
        this.current = { points: [lastX, lastY, s.x, s.y], width, eraser: s.eraser }
      } else {
        c.points.push(s.x, s.y)
      }
    }
    let c = this.current
    // A one-point chunk would draw nothing; draw it as a dot (zero-length segment).
    let live = c ? { ...c, points: c.points.length === 2 ? [...c.points, c.points[0], c.points[1]] : c.points.slice() } : null
    for (let f of finished) if (f.points.length === 2) f.points.push(f.points[0], f.points[1])
    return { finished, live, hover }
  }

  /** Forgets the current stroke. */
  reset() {
    this.current = null
  }
}
