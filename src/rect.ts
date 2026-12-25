// Rectangles of the tablet's screen, in its pixels (Rect of remlink/protocol).

import type { Rect } from "./protocol.ts"

export type { Rect }

/** Whether the point is in `r` (its right and bottom edges excluded). */
export function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h
}

/** The bounding box of both; null stands for nothing, so `union(dirty, r)` accumulates. */
export function union(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b
  if (!b) return a
  let x = Math.min(a.x, b.x)
  let y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/** `r` grown by `by` on every side. */
export function grow(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by }
}

/**
 * `r` snapped out to whole pixels and clipped to a width x height screen,
 * ready for an IMAGE; null when nothing of it is on the screen.
 */
export function clip(r: Rect, width: number, height: number): Rect | null {
  let x0 = Math.max(0, Math.floor(r.x))
  let y0 = Math.max(0, Math.floor(r.y))
  let x1 = Math.min(width, Math.ceil(r.x + r.w))
  let y1 = Math.min(height, Math.ceil(r.y + r.h))
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}
