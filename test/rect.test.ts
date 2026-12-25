import { test, expect } from "bun:test"
import { inflateSync } from "node:zlib"
import { clip, grow, inRect, subtract, union, within, type Rect } from "../src/rect.ts"
import { inkBox, MAX_INK_REACH } from "../src/strokes.ts"
import { cropGray } from "../src/protocol.ts"
import { deflate } from "../src/gray-zlib.ts"

test("inRect takes the left and top edges, not the right and bottom ones", () => {
  let r = { x: 10, y: 20, w: 5, h: 5 }
  expect([inRect(r, 10, 20), inRect(r, 14.9, 24.9), inRect(r, 15, 22), inRect(r, 12, 25), inRect(r, 9.9, 22)]).toEqual([true, true, false, false, false])
})

test("within: a rect wholly inside another, its edges on the other's included", () => {
  let outer = { x: 10, y: 20, w: 30, h: 40 }
  expect(within(outer, outer)).toBe(true)
  expect(within({ x: 10, y: 20, w: 1, h: 1 }, outer)).toBe(true)
  expect(within({ x: 39, y: 59, w: 1, h: 1 }, outer)).toBe(true)
  expect(within({ x: 9.5, y: 30, w: 1, h: 1 }, outer)).toBe(false)
  expect(within({ x: 39.5, y: 30, w: 1, h: 1 }, outer)).toBe(false)
  expect(within({ x: 20, y: 19, w: 1, h: 1 }, outer)).toBe(false)
  expect(within({ x: 20, y: 30, w: 1, h: 31 }, outer)).toBe(false)
  expect(within({ x: 0, y: 0, w: 100, h: 100 }, outer)).toBe(false) // around it, not in it
})

test("union is the bounding box, null being nothing", () => {
  expect(union(null, null)).toBe(null)
  expect(union(null, { x: 1, y: 2, w: 3, h: 4 })).toEqual({ x: 1, y: 2, w: 3, h: 4 })
  expect(union({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 1, w: 1, h: 4 })).toEqual({ x: 0, y: 0, w: 6, h: 5 })
})

test("clip snaps out to whole pixels and keeps to the screen", () => {
  expect(clip({ x: 1.5, y: -3, w: 2, h: 5.2 }, 100, 100)).toEqual({ x: 1, y: 0, w: 3, h: 3 })
  expect(clip({ x: 95, y: 95, w: 10, h: 10 }, 100, 100)).toEqual({ x: 95, y: 95, w: 5, h: 5 })
  expect(clip({ x: 100, y: 0, w: 10, h: 10 }, 100, 100)).toBe(null)
  expect(grow({ x: 10, y: 10, w: 1, h: 2 }, 3)).toEqual({ x: 7, y: 7, w: 7, h: 8 })
})

test("inkBox reaches MAX_INK_REACH from the sample, half the eraser", () => {
  expect(MAX_INK_REACH).toBe(12)
  expect(inkBox(100, 50.5)).toEqual({ x: 88, y: 38.5, w: 24, h: 24 })
})

test("cropGray cuts a rect out of a screen of gray, a full-width one without a copy", () => {
  // 4 x 3: rows 0..3, 4..7, 8..11
  let gray = Uint8Array.from({ length: 12 }, (_, i) => i)
  expect(Array.from(cropGray(gray, 4, { x: 1, y: 1, w: 2, h: 2 }))).toEqual([5, 6, 9, 10])
  let rows = cropGray(gray, 4, { x: 0, y: 1, w: 4, h: 2 })
  expect(Array.from(rows)).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
  expect(rows.buffer).toBe(gray.buffer)
})

test("cropGray takes gray in any buffer, shared memory too", () => {
  let gray: Uint8Array = new Uint8Array(new SharedArrayBuffer(12))
  gray.forEach((_, i) => (gray[i] = i))
  expect(gray.buffer).toBeInstanceOf(SharedArrayBuffer)
  expect(Array.from(cropGray(gray, 4, { x: 2, y: 0, w: 2, h: 3 }))).toEqual([2, 3, 6, 7, 10, 11])
})

test("deflate gives the zlib stream of bytes at hand", async () => {
  let gray = new Uint8Array([0, 255, 128, 7])
  expect(Array.from(inflateSync(await deflate(gray)))).toEqual([0, 255, 128, 7])
})

test("subtract leaves the rect around a button against its top edge as three rectangles", () => {
  expect(subtract({ x: 0, y: 0, w: 1404, h: 1872 }, [{ x: 1200, y: 0, w: 160, h: 80 }])).toEqual([
    { x: 0, y: 0, w: 1200, h: 80 },
    { x: 1360, y: 0, w: 44, h: 80 },
    { x: 0, y: 80, w: 1404, h: 1792 },
  ])
})

test("subtract merges a piece into the one above it with the same edges", () => {
  // Two buttons side by side, of different heights: the strip right of both is one rect.
  let out = subtract({ x: 0, y: 0, w: 400, h: 300 }, [{ x: 0, y: 0, w: 100, h: 50 }, { x: 200, y: 0, w: 100, h: 80 }])
  expect(out).toEqual([
    { x: 100, y: 0, w: 100, h: 50 },
    { x: 300, y: 0, w: 100, h: 80 }, // one rect over two bands
    { x: 0, y: 50, w: 200, h: 30 },
    { x: 0, y: 80, w: 400, h: 220 },
  ])
})

test("subtract of nothing is the rect; of everything, nothing", () => {
  let r = { x: 5, y: 6, w: 7, h: 8 }
  expect(subtract(r, [])).toEqual([r])
  expect(subtract(r, [{ x: 0, y: 0, w: 100, h: 100 }])).toEqual([])
  expect(subtract(r, [{ x: 50, y: 50, w: 10, h: 10 }])).toEqual([r]) // a hole outside it
})

test("subtract covers every pixel outside the holes exactly once, and none inside", () => {
  let seed = 7
  let rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n)
  let r = { x: 2, y: 3, w: 30, h: 25 }
  let has = (q: Rect, x: number, y: number) => inRect(q, x + 0.5, y + 0.5)
  for (let trial = 0; trial < 300; trial++) {
    let holes = Array.from({ length: rand(7) }, () => ({ x: rand(36), y: rand(32), w: 1 + rand(12), h: 1 + rand(12) }))
    let out = subtract(r, holes)
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 36; x++) {
        let want = has(r, x, y) && !holes.some(h => has(h, x, y)) ? 1 : 0
        expect([x, y, out.filter(q => has(q, x, y)).length]).toEqual([x, y, want])
      }
  }
})
