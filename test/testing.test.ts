import { test, expect } from "bun:test"
import { createLink } from "../src/link.ts"
import type { PenSample } from "../src/protocol.ts"
import { fakeServer } from "../src/testing.ts"

test("the fake tablet's samples take `t` from its clock, counted from the session's start, unless given one", async () => {
  let now = 5000
  let tablet = fakeServer({ clock: () => now })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let pen: PenSample[] = []
  link.onPen(s => void pen.push(...s))
  link.connect()
  let session = await tablet.waitForSession()
  now = 5250
  session.pen([{ x: 1, y: 1 }, { x: 2, y: 2, t: 7 }])
  await new Promise(r => setTimeout(r, 10))
  expect(pen.map(s => s.t)).toEqual([250, 7])
  link.dispose()
})
