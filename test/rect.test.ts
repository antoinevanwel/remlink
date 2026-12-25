import { test, expect } from "bun:test"
import { inflateSync } from "node:zlib"
import { clip, grow, inRect, union } from "../src/rect.ts"
import { inkBox, MAX_INK_REACH } from "../src/strokes.ts"
import { cropGray } from "../src/protocol.ts"
import { deflate } from "../src/gray-zlib.ts"

test("inRect takes the left and top edges, not the right and bottom ones", () => {
  let r = { x: 10, y: 20, w: 5, h: 5 }
  expect([inRect(r, 10, 20), inRect(r, 14.9, 24.9), inRect(r, 15, 22), inRect(r, 12, 25), inRect(r, 9.9, 22)]).toEqual([true, true, false, false, false])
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
