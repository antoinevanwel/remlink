// Turns pen samples into drawable ink.
//
// A stroke is split into chunks of constant width: a polyline is drawn at one
// width, and pressure changes the width along the stroke. A new chunk
// starts whenever the pressure-derived width moves to another whole pixel,
// sharing its first point with the previous chunk's last so there is no gap.

import type { PenSample } from "./protocol.ts"

export type Chunk = {
  /** Flat [x0, y0, x1, y1, ...] in screen pixels of the device. */
  points: number[]
  width: number
  eraser: boolean
}

export type Hover = { x: number; y: number; eraser: boolean }

export type PenUpdate = {
  /** Chunks completed by this batch, in drawing order. */
  finished: Chunk[]
  /** The chunk still being drawn (a fresh copy), or null when the pen is up. */
  live: Chunk | null
  /** Where the pen hovers (in range, not touching), or null. */
  hover: Hover | null
}

export const ERASER_WIDTH = 24

/** Same mapping as the agent's own ink (device/src/InkCanvas.cpp). */
export function inkWidth(pressure: number): number {
  return Math.round(1.5 + 4.5 * pressure)
}

export class StrokeBuilder {
  private current: Chunk | null = null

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
      let width = s.eraser ? ERASER_WIDTH : Math.max(1, inkWidth(s.pressure))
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

  reset() {
    this.current = null
  }
}
