import { test, expect } from "bun:test"
import { PalmFilter, PALM_MS } from "../src/touch.ts"
import type { PenSample, TouchSample } from "../src/protocol.ts"

function finger(t: number, id: number, touching = true, x = 100, y = 200): TouchSample {
  return { t, id, x, y, pressure: touching ? 0.4 : 0, size: touching ? 12 : 0, touching }
}

function pen(t: number, inRange: boolean, touching = false): PenSample {
  return { t, x: 500, y: 500, pressure: touching ? 0.5 : 0, tiltX: 0, tiltY: 0, distance: 0, touching, eraser: false, inRange, sideButton: false }
}

test("a finger passes through unchanged while the pen is away", () => {
  let f = new PalmFilter()
  let down = finger(10, 0), move = finger(20, 0, true, 110, 200), up = finger(30, 0, false, 110, 200)
  expect(f.touch([down, move])).toEqual([down, move])
  expect(f.touch([up])).toEqual([up])
})

test("a contact that starts while the pen is in range is the palm, for all its life", () => {
  let f = new PalmFilter()
  expect(f.pen([pen(0, true)])).toEqual([])
  expect(f.touch([finger(10, 0)])).toEqual([])
  f.pen([pen(20, false)]) // the pen leaves; the hand is still down
  expect(f.touch([finger(5000, 0, true, 120, 200), finger(5010, 0, false)])).toEqual([])
  // Its id is free again: the next contact in that slot is judged afresh.
  let next = finger(6000, 0)
  expect(f.touch([next])).toEqual([next])
})

test("a contact that starts just after the pen left is still the hand, a later one a finger", () => {
  let f = new PalmFilter()
  f.pen([pen(0, true), pen(1000, false)])
  expect(f.touch([finger(1000 + PALM_MS - 1, 0)])).toEqual([])
  let later = finger(1000 + PALM_MS, 1)
  expect(f.touch([later])).toEqual([later])
})

test("a hand that landed before the pen came in range is cancelled, not lifted", () => {
  let f = new PalmFilter()
  let palm = finger(10, 0, true, 700, 900), other = finger(12, 3, true, 50, 60)
  expect(f.touch([palm, other])).toEqual([palm, other])
  expect(f.pen([pen(40, false), pen(50, true), pen(60, true, true)])).toEqual([
    { t: 50, id: 0, x: 700, y: 900, pressure: 0, size: 0, touching: false, cancelled: true },
    { t: 50, id: 3, x: 50, y: 60, pressure: 0, size: 0, touching: false, cancelled: true },
  ])
  // What it does from then on, its lift included, is nobody's business.
  expect(f.touch([finger(70, 0, true, 705, 900), finger(80, 0, false, 705, 900)])).toEqual([])
  expect(f.pen([pen(90, true)])).toEqual([])
})

test("the end of a contact that was never seen to start is dropped; a cancelled end passes", () => {
  let f = new PalmFilter()
  expect(f.touch([finger(10, 5, false)])).toEqual([])
  let down = finger(20, 1)
  let dropped: TouchSample = { ...down, pressure: 0, size: 0, touching: false, cancelled: true } // as the link ends it
  expect(f.touch([down, dropped])).toEqual([down, dropped])
})

test("a custom window, and reset", () => {
  let f = new PalmFilter(50)
  f.pen([pen(0, true), pen(100, false)])
  let a = finger(150, 0)
  expect(f.touch([a])).toEqual([a])
  f.pen([pen(200, true)])
  f.reset()
  let b = finger(210, 1)
  expect(f.touch([b])).toEqual([b]) // the pen is forgotten too
})

test("after a reconnect, whose server's clock starts again, a finger is a finger", () => {
  let f = new PalmFilter()
  f.pen([pen(599_000, true), pen(600_000, false)])
  // A touch batch a little behind the pen's is still of the same clock.
  expect(f.touch([finger(599_990, 0), finger(600_010, 0, false)])).toEqual([])

  let down = finger(20_000, 0), up = finger(20_050, 0, false)
  expect(f.touch([down, up])).toEqual([down, up])
  let later = finger(600_100, 1) // the old time is forgotten, not waiting ahead
  expect(f.touch([later])).toEqual([later])
})
