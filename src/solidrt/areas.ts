// The areas a mirror still has to push, kept apart where that is cheaper.
// Pure, so that it is tested without a tablet.

import type { Rect } from "../protocol.ts"
import { inkBox, type Chunk } from "../strokes.ts"
import { union } from "../rect.ts"

/**
 * How many pixels that did not change a push may carry to save a push of
 * its own, which costs two frames, a round trip and a refresh of the
 * screen. About 4% of the page.
 */
const JOIN_WASTE = 100_000

/**
 * How many areas may wait. Each push takes its turn, so many small ones are
 * slower than a few that carry more.
 */
const MAX_AREAS = 6

/** Whether `a` and `b` have a part in common; edges that touch are not one. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/**
 * `areas` with `area` added at the end, joined with those near it. Overlap
 * alone is no reason to join: a bar across the page and one down it would
 * become the page. An area clear of `stroke` is not joined into one that is
 * on it, which has to wait for the pen. Past MAX_AREAS, the two that waste
 * the least are joined all the same.
 */
export function addArea(areas: Rect[], area: Rect, stroke: Rect | null = null): Rect[] {
  let apart = [...areas]
  let waste = (a: Rect, b: Rect, joined: Rect) => joined.w * joined.h - a.w * a.h - b.w * b.h
  let waits = (a: Rect, b: Rect, joined: Rect) => stroke !== null && overlaps(joined, stroke) && !(overlaps(a, stroke) && overlaps(b, stroke))
  for (let i = 0; i < apart.length; ) {
    let other = apart[i]
    let joined = union(other, area)!
    if (waste(other, area, joined) <= JOIN_WASTE && !waits(other, area, joined)) {
      // The larger area can be near one it was not near before.
      area = joined
      apart.splice(i, 1)
      i = 0
    } else i++
  }
  apart.push(area)
  if (apart.length <= MAX_AREAS) return apart
  let best: { a: Rect; b: Rect; joined: Rect; waste: number } | null = null
  for (let [i, a] of apart.entries()) {
    for (let b of apart.slice(i + 1)) {
      let joined = union(a, b)!
      let w = waste(a, b, joined)
      if (!waits(a, b, joined) && (!best || w < best.waste)) best = { a, b, joined, waste: w }
    }
  }
  if (!best) return apart
  let { a, b, joined } = best
  return addArea(apart.filter(r => r !== a && r !== b), joined, stroke)
}

/**
 * What tells a chunk apart from the others: an app with a store of its own
 * can give new objects for the same ink each time.
 */
export function chunkKey({ points, width, eraser }: Chunk): string {
  return `${width} ${eraser} ${points.length} ${points.slice(0, 2)} ${points.slice(-2)}`
}

/** The area the ink of a chunk can cover. */
export function chunkArea({ points }: Chunk): Rect | null {
  let area: Rect | null = null
  for (let i = 0; i + 1 < points.length; i += 2) area = union(area, inkBox(points[i], points[i + 1]))
  return area
}
