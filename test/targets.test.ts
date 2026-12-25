import { test, expect } from "bun:test"
import type { PenSample, TouchSample } from "../src/protocol.ts"
import { PenRouter, TouchRouter } from "../src/targets.ts"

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

test("a finger presses the target it lands on, at the down", () => {
  let r = touchRouter()
  expect(r.push([f(1, 110, 110, true)])).toEqual(["clear"])
  // Moving and lifting press nothing more, wherever the finger goes.
  expect(r.push([f(1, 300, 300, true), f(1, 300, 300, false)])).toEqual([])
})

test("a finger that lands elsewhere presses nothing, even when it slides onto a target", () => {
  expect(touchRouter().push([f(2, 10, 10, true), f(2, 110, 110, true), f(2, 110, 110, false)])).toEqual([])
})

test("a pen press on a target ended by a dropped link is no tap", () => {
  let r = router().push([s(110, 110, true), { ...s(110, 110, false), inRange: false, cancelled: true }])
  expect(r.taps).toEqual([])
  expect(r.cancelled).toBe(1)
})

test("a contact's id is free again once it ends, cancelled or not", () => {
  let r = touchRouter()
  expect(r.push([f(1, 110, 110, true), { ...f(1, 110, 110, false), cancelled: true }])).toEqual(["clear"])
  expect(r.push([f(1, 110, 110, true)])).toEqual(["clear"])
})

test("a tap fires on the targets as they are at lift", () => {
  let targets = [{ id: "a" as "a" | "b", rect: { x: 0, y: 0, w: 10, h: 10 } }]
  let r = new PenRouter(() => targets)
  r.push([s(5, 5, true)])
  targets = [{ id: "b", rect: { x: 0, y: 0, w: 10, h: 10 } }] // the page changed under the pen
  expect(r.push([s(5, 5, false)])).toEqual({ ink: [expect.objectContaining({ touching: false })], taps: [], cancelled: 1 })
})
