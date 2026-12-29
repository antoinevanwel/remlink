import { test, expect } from "@solidrt/test"
import type { Rect } from "../src/protocol.ts"
import { addArea, chunkArea, chunkKey } from "../src/solidrt/areas.ts"

test("areas near each other are joined, areas far apart are not", async () => {
  let a = { x: 100, y: 100, w: 4, h: 4 }
  expect(addArea([a], { x: 300, y: 50, w: 4, h: 4 })).toEqual([{ x: 100, y: 50, w: 204, h: 54 }])
  let corner = { x: 1300, y: 1800, w: 50, h: 50 }
  expect(addArea([a], corner)).toEqual([a, corner])
  expect(addArea([a, corner], a)).toEqual([corner, a])
})

test("two bars that cross stay apart: together they are the page", async () => {
  let across = { x: 0, y: 900, w: 1404, h: 60 }
  let down = { x: 700, y: 0, w: 60, h: 1872 }
  expect(addArea([across], down)).toEqual([across, down])
})

test("an area that joins two makes them one", async () => {
  let left = { x: 0, y: 0, w: 400, h: 400 }
  let right = { x: 800, y: 0, w: 400, h: 400 }
  expect(addArea([left], right)).toEqual([left, right])
  expect(addArea([left, right], { x: 400, y: 0, w: 400, h: 400 })).toEqual([{ x: 0, y: 0, w: 1200, h: 400 }])
})

test("areas on both sides of the stroke stay apart, areas on it are joined", async () => {
  let stroke = { x: 200, y: 0, w: 100, h: 100 }
  let left = { x: 100, y: 0, w: 50, h: 50 }
  let right = { x: 350, y: 0, w: 50, h: 50 }
  expect(addArea([left], right, stroke)).toEqual([left, right])
  expect(addArea([left], right)).toEqual([{ x: 100, y: 0, w: 300, h: 50 }])
  let on = { x: 210, y: 0, w: 20, h: 20 }
  expect(addArea([left], on, stroke)).toEqual([left, on]) // left does not have to wait
  expect(addArea([on], { x: 260, y: 0, w: 20, h: 20 }, stroke)).toEqual([{ x: 210, y: 0, w: 70, h: 20 }])
})

test("many small areas do not each become a push", async () => {
  let spread = Array.from({ length: 20 }, (_, i) => ({ x: (i % 4) * 400, y: Math.floor(i / 4) * 400, w: 20, h: 20 }))
  let areas: Rect[] = []
  for (let r of spread) areas = addArea(areas, r)
  expect(areas.length).toBeLessThanOrEqual(6)
  // None is lost.
  for (let r of spread) expect(areas.some(a => a.x <= r.x && a.y <= r.y && a.x + a.w >= r.x + 20 && a.y + a.h >= r.y + 20)).toBe(true)
})

test("a chunk is known by its ink, not by its object", async () => {
  let chunk = { points: [1, 2, 3, 4], width: 4, eraser: false }
  expect(chunkKey({ ...chunk, points: [1, 2, 3, 4] })).toBe(chunkKey(chunk))
  expect(chunkKey({ ...chunk, points: [1, 2, 3, 5] })).not.toBe(chunkKey(chunk))
  expect(chunkKey({ ...chunk, eraser: true })).not.toBe(chunkKey(chunk))
})

test("a chunk's area reaches as far as the widest ink", async () => {
  expect(chunkArea({ points: [100, 100, 200, 150], width: 4, eraser: false })).toEqual({ x: 88, y: 88, w: 124, h: 74 })
})
