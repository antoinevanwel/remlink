// Rectangles of the tablet's screen, in its pixels (Rect of remlink/protocol).

import type { Rect } from "./protocol.ts"

export type { Rect }

/** Whether the point is in `r` (its right and bottom edges excluded). */
export function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h
}

/** Whether `r` lies wholly within `outer`, edges included: a rect is within itself. */
export function within(r: Rect, outer: Rect): boolean {
  return r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w && r.y + r.h <= outer.y + outer.h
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

/**
 * `r` without the `holes`, as rectangles that do not overlap, top to bottom;
 * [] when nothing is left. `r` is cut into horizontal bands at the holes'
 * top and bottom edges, each band into pieces between the holes it crosses,
 * and a piece is merged into the one above it when they have the same left
 * and right edges, so a page of buttons gives a few rectangles.
 */
export function subtract(r: Rect, holes: Rect[]): Rect[] {
  let top = r.y, bottom = r.y + r.h
  let hs = holes
    .map(h => {
      let x0 = Math.max(h.x, r.x), x1 = Math.min(h.x + h.w, r.x + r.w)
      let y0 = Math.max(h.y, top), y1 = Math.min(h.y + h.h, bottom)
      return { x0, x1, y0, y1 }
    })
    .filter(h => h.x1 > h.x0 && h.y1 > h.y0)
  let cuts = [...new Set([top, bottom, ...hs.flatMap(h => [h.y0, h.y1])])].sort((a, b) => a - b)
  let out: Rect[] = []
  let above: Rect[] = [] // the pieces that reach the band's top edge
  for (let i = 0; i + 1 < cuts.length; i++) {
    let y0 = cuts[i], y1 = cuts[i + 1]
    // The holes in this band cover all of it, top to bottom: cuts include their edges.
    let crossing = hs.filter(h => h.y0 < y1 && h.y1 > y0).sort((a, b) => a.x0 - b.x0)
    let next: Rect[] = []
    let x = r.x
    let piece = (x0: number, x1: number) => {
      if (x1 <= x0) return
      let up = above.find(p => p.x === x0 && p.w === x1 - x0)
      if (up) up.h += y1 - y0
      else out.push((up = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }))
      next.push(up)
    }
    for (let h of crossing) {
      piece(x, h.x0)
      x = Math.max(x, h.x1)
    }
    piece(x, r.x + r.w)
    above = next
  }
  return out
}
