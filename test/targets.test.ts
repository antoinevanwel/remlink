import { test, expect } from "bun:test"
import type { PenSample, TouchSample } from "../src/protocol.ts"
import { PenRouter, TouchRouter, hitTarget, inkAreaWithout } from "../src/targets.ts"

let router = () => new PenRouter(() => [{ id: "clear" as const, rect: { x: 100, y: 100, w: 50, h: 50 } }])

function s(x: number, y: number, touching: boolean, eraser = false): PenSample {
  return { t: 0, x, y, pressure: touching ? 2000 : 0, tiltX: 0, tiltY: 0, distance: 0, touching, eraser, inRange: true, sideButton: false }
}

test("a stroke that starts on a target taps it at lift", () => {
  let r = router().push([s(110, 110, true), s(120, 120, true), s(120, 120, false)])
  expect(r.taps).toEqual(["clear"])
  expect(r.ink.filter(p => p.touching)).toEqual([])
})

test("a press that slides off the target is cancelled, not a tap", () => {
  let r = router().push([s(110, 110, true), s(300, 300, true), s(300, 300, false)])
  expect(r.taps).toEqual([])
  expect(r.cancelled).toBe(1)
})

test("a stroke that starts elsewhere is ink, even when it crosses a target", () => {
  let r = router().push([s(10, 10, true), s(120, 120, true), s(120, 120, false)])
  expect(r.taps).toEqual([])
  expect(r.ink.filter(p => p.touching).length).toBe(2)
})

test("the eraser on a target does nothing", () => {
  let r = router().push([s(110, 110, true, true), s(110, 110, false, true)])
  expect(r.taps).toEqual([])
  expect(r.ink.filter(p => p.touching)).toEqual([])
})

function f(id: number, x: number, y: number, touching: boolean, t = 1000): TouchSample {
  return { t, id, x, y, pressure: touching ? 0.5 : 0, size: touching ? 20 : 0, touching }
}

let touchRouter = () => new TouchRouter(() => [{ id: "clear" as const, rect: { x: 100, y: 100, w: 50, h: 50 } }])

test("a finger taps the target it went down on when it lifts there", () => {
  let r = touchRouter()
  expect(r.push([f(1, 110, 110, true), f(1, 120, 115, true)])).toEqual([])
  expect(r.push([f(1, 125, 118, false)])).toEqual(["clear"])
})

test("a finger that slides off the target taps nothing, unless it lifts back on it", () => {
  expect(touchRouter().push([f(1, 110, 110, true), f(1, 300, 300, true), f(1, 300, 300, false)])).toEqual([])
  expect(touchRouter().push([f(1, 110, 110, true), f(1, 300, 300, true), f(1, 120, 120, false)])).toEqual(["clear"])
})

test("at lift the router tests where the finger left the glass, not its last touching sample", () => {
  expect(touchRouter().push([f(1, 110, 110, true), f(1, 148, 110, true), f(1, 160, 110, false)])).toEqual([])
})

test("a finger that lands elsewhere taps nothing, even when it slides onto a target", () => {
  expect(touchRouter().push([f(2, 10, 10, true), f(2, 110, 110, true), f(2, 110, 110, false)])).toEqual([])
})

test("a contact ended cancelled is no tap: the palm, or a dropped link", () => {
  expect(touchRouter().push([f(1, 110, 110, true), { ...f(1, 110, 110, false), cancelled: true }])).toEqual([])
})

test("fingers down together tap each their own target", () => {
  let r = new TouchRouter(() => [
    { id: "a" as "a" | "b", rect: { x: 0, y: 0, w: 10, h: 10 } },
    { id: "b", rect: { x: 20, y: 0, w: 10, h: 10 } },
  ])
  expect(r.push([f(1, 5, 5, true), f(2, 25, 5, true)])).toEqual([])
  expect(r.push([f(2, 25, 5, false), f(1, 5, 5, false)])).toEqual(["b", "a"])
})

test("a finger's tap fires on the targets as they are at lift", () => {
  let targets = [{ id: "a" as "a" | "b", rect: { x: 0, y: 0, w: 10, h: 10 } }]
  let r = new TouchRouter(() => targets)
  r.push([f(1, 5, 5, true)])
  targets = [{ id: "b", rect: { x: 0, y: 0, w: 10, h: 10 } }] // the page changed under the finger
  expect(r.push([f(1, 5, 5, false)])).toEqual([])
})

test("a pen press on a target ended by a dropped link is no tap", () => {
  let r = router().push([s(110, 110, true), { ...s(110, 110, false), inRange: false, cancelled: true }])
  expect(r.taps).toEqual([])
  expect(r.cancelled).toBe(1)
})

test("a contact's id is free again once it ends, cancelled or not", () => {
  let r = touchRouter()
  expect(r.push([f(1, 10, 10, true), { ...f(1, 10, 10, false), cancelled: true }])).toEqual([])
  expect(r.push([f(1, 110, 110, true), f(1, 110, 110, false)])).toEqual(["clear"])
  expect(r.push([f(1, 110, 110, true), f(1, 110, 110, false)])).toEqual(["clear"])
})

test("reset forgets the contacts down: their lifts tap nothing", () => {
  let r = touchRouter()
  r.push([f(1, 110, 110, true)])
  r.reset()
  expect(r.push([f(1, 110, 110, false)])).toEqual([])
})

test("a tap fires on the targets as they are at lift", () => {
  let targets = [{ id: "a" as "a" | "b", rect: { x: 0, y: 0, w: 10, h: 10 } }]
  let r = new PenRouter(() => targets)
  r.push([s(5, 5, true)])
  targets = [{ id: "b", rect: { x: 0, y: 0, w: 10, h: 10 } }] // the page changed under the pen
  expect(r.push([s(5, 5, false)])).toEqual({ ink: [expect.objectContaining({ touching: false })], taps: [], cancelled: 1 })
})

test("the ink area without a button against the top edge is the three rectangles around it", () => {
  expect(inkAreaWithout([{ id: "clear", rect: { x: 1200, y: 0, w: 160, h: 80 } }], 1404, 1872)).toEqual([
    { x: 0, y: 0, w: 1199, h: 81 },
    { x: 1361, y: 0, w: 43, h: 81 },
    { x: 0, y: 81, w: 1404, h: 1791 },
  ])
  expect(inkAreaWithout([], 1404, 1872)).toEqual([{ x: 0, y: 0, w: 1404, h: 1872 }])
  expect(inkAreaWithout([{ id: "all", rect: { x: -5, y: -5, w: 2000, h: 2000 } }], 1404, 1872)).toEqual([])
})

test("with an ink area, a stroke that starts outside it is not ink, one that leaves it is", () => {
  let r = new PenRouter(() => [{ id: "clear" as const, rect: { x: 100, y: 100, w: 50, h: 50 } }], () => [{ x: 0, y: 200, w: 300, h: 100 }])
  let out = r.push([s(10, 10, true), s(10, 250, true), s(10, 250, false)])
  expect(out.ink.filter(p => p.touching)).toEqual([])
  expect(out.cancelled).toBe(0)
  expect(r.push([s(10, 250, true), s(10, 10, true), s(10, 10, false)]).ink.filter(p => p.touching).length).toBe(2)
  expect(r.push([s(110, 110, true), s(110, 110, false)]).taps).toEqual(["clear"])
  expect(r.push([s(10, 10, true, true), s(10, 10, false, true)]).ink.filter(p => p.touching)).toEqual([]) // the eraser
})

test("the server's ink area is a pixel inside the ink area, but reaches the screen's edges", () => {
  expect(inkAreaWithout([], 1404, 1872, 1, [{ x: 100, y: 200, w: 500, h: 300 }])).toEqual([{ x: 101, y: 201, w: 498, h: 298 }])
  expect(inkAreaWithout([], 1404, 1872, 1, [{ x: 0, y: 1000, w: 1404, h: 872 }])).toEqual([{ x: 0, y: 1001, w: 1404, h: 871 }])
  // Two that touch are one: no gap between them.
  expect(inkAreaWithout([], 1404, 1872, 1, [{ x: 0, y: 0, w: 700, h: 1872 }, { x: 700, y: 0, w: 704, h: 1872 }])).toEqual([{ x: 0, y: 0, w: 1404, h: 1872 }])
  expect(inkAreaWithout([], 1404, 1872, 1, [])).toEqual([])
})

test("no pen-down outside the ink area is ink for the server, which rounds the point", () => {
  let seed = 5
  let rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648)
  for (let trial = 0; trial < 200; trial++) {
    let areas = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => ({ x: rand() * 150, y: rand() * 150, w: 5 + rand() * 60, h: 5 + rand() * 60 }))
    let server = inkAreaWithout([], 220, 220, 1, areas)
    let r = new PenRouter(() => [], () => areas)
    for (let i = 0; i < 400; i++) {
      let x = rand() * 220, y = rand() * 220
      if (r.push([s(x, y, true), s(x, y, false)]).ink.some(p => p.touching)) continue
      let px = Math.round(x), py = Math.round(y)
      expect(server.some(a => px >= a.x && px < a.x + a.w && py >= a.y && py < a.y + a.h)).toBe(false)
    }
  }
})

test("no pen-down that taps a target is in the ink area as the server tests it", () => {
  let seed = 3
  let rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed / 2147483648)
  for (let trial = 0; trial < 200; trial++) {
    let targets = Array.from({ length: 1 + Math.floor(rand() * 4) }, (_, i) => ({
      id: `t${i}`,
      rect: { x: 10 + rand() * 150, y: 10 + rand() * 150, w: 5 + rand() * 40, h: 5 + rand() * 40 },
    }))
    let area = inkAreaWithout(targets, 220, 220)
    for (let i = 0; i < 400; i++) {
      let x = rand() * 220, y = rand() * 220
      if (hitTarget(targets, x, y) === null) continue
      // InkCanvas: m_inkArea.contains(p.toPoint()), the point rounded to the nearest pixel.
      let px = Math.round(x), py = Math.round(y)
      expect(area.some(r => px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h)).toBe(false)
    }
  }
})
