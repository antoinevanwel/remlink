import { test, expect } from "@solidrt/test"
import { createLink } from "../src/link.ts"
import type { PenSample, TouchSample } from "../src/protocol.ts"
import { fakeServer } from "../src/testing.ts"
import { PalmFilter, PALM_MS } from "../src/touch.ts"

// The harness keeps performance.now() at 0 and moves the date with its
// frames: the fake tablet's samples must take their time from what moves.
test("under the test harness the fake tablet's samples carry app time, so a finger after the pen is a finger", async app => {
  await app.mount(() => <view />)
  let tablet = fakeServer()
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let pen: PenSample[] = []
  let touch: TouchSample[] = []
  link.onPen(s => void pen.push(...s))
  link.onTouch(s => void touch.push(...s))
  link.connect()
  await app.until(() => link.isConnected())

  tablet.pen([{ x: 10, y: 10 }]) // hovering
  tablet.pen([{ x: 10, y: 10, inRange: false }]) // gone
  await app.advance(PALM_MS * 2)
  tablet.touch([{ id: 1, x: 500, y: 500 }])
  await app.until(() => touch.length === 1)
  expect(touch[0].t - pen[1].t).toBeGreaterThanOrEqual(PALM_MS * 2)

  let palm = new PalmFilter()
  palm.pen(pen)
  expect(palm.touch(touch)).toEqual(touch)
  link.dispose()
})
