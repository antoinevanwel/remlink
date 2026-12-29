import { test, expect, type TestApp } from "@solidrt/test"
import { createSignal, Show } from "solid-js"
import { rectToTablet, toTablet, viewerSize, type Orientation } from "../src/orientation.ts"
import type { Rect } from "../src/protocol.ts"
import { clip } from "../src/rect.ts"
import { createTabletInput, createTabletLink, type TabletInput, type TabletLink } from "../src/solidrt/index.ts"
import { inkAreaWithout, type Target } from "../src/targets.ts"
import { fakeServer, type FakeSession } from "../src/testing.ts"
import { PALM_MS } from "../src/touch.ts"

const W = 1404
const H = 1872

type Id = "a" | "b"
// Side by side, 10 px apart: each is within the other's slop.
const A: Target<Id> = { id: "a", rect: { x: 100, y: 100, w: 100, h: 60 } }
const B: Target<Id> = { id: "b", rect: { x: 210, y: 100, w: 100, h: 60 } }

/** A page's input on a fake tablet that is connected. Points are the viewer's pixels. */
async function setup(app: TestApp, start: Orientation = "portrait", inkArea?: () => Rect[]) {
  let fake = fakeServer()
  let [orientation, setOrientation] = createSignal<Orientation>(start)
  let [targets, setTargets] = createSignal<Target<Id>[]>([A, B])
  let [shown, setShown] = createSignal(true)
  let taps: Id[] = []
  let link!: TabletLink
  let input!: TabletInput
  function Page() {
    input = createTabletInput<Id>({ link, width: W, height: H, orientation, targets, inkArea, onTap: id => void taps.push(id) })
    return <view />
  }
  function Root() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    return (
      <Show when={shown()}>
        <Page />
      </Show>
    )
  }
  await app.mount(() => <Root />)
  link.connect()
  await app.until(() => link.isConnected())
  let at = (x: number, y: number) => {
    let [tx, ty] = toTablet(orientation(), x, y, W, H)
    return { x: tx, y: ty }
  }
  /** Moves the pen, down, through the points; `lift` takes it off and away at the last. */
  let pen = async (points: [number, number][], lift = true) => {
    let end = points.at(-1)!
    fake.pen(points.map(([x, y]) => ({ ...at(x, y), touching: true })))
    if (lift) fake.pen([at(...end), { ...at(...end), inRange: false }])
    await app.settle()
  }
  let finger = async (x: number, y: number) => {
    fake.touch([{ id: 1, ...at(x, y) }, { id: 1, ...at(x, y), touching: false }])
    await app.settle()
  }
  return { fake, link, input: () => input, taps, pen, finger, at, setOrientation, setTargets, setShown }
}

/** The ink area the server was last told. */
function inkArea(session: FakeSession) {
  return session.received.filter(f => f.type === "setInk").at(-1)
}

for (let orientation of ["portrait", "landscape"] as const) {
  test(`${orientation}: the pen inks the page and taps the targets, a finger taps them`, async app => {
    let { fake, input, taps, pen, finger } = await setup(app, orientation)
    let view = viewerSize(orientation, W, H)
    expect(inkArea(fake.sessions[0])).toEqual({
      type: "setInk",
      on: true,
      area: inkAreaWithout([A, B], view.width, view.height).map(r => rectToTablet(orientation, r, W, H)),
    })

    await pen([[150, 130]])
    expect(taps).toEqual(["a"])
    expect(input().finished()).toEqual([])
    await pen([[500, 600], [700, 600]])
    expect(input().finished().map(c => c.points)).toEqual([[500, 600, 700, 600]])

    await app.advance(PALM_MS * 2)
    await finger(260, 130)
    expect(taps).toEqual(["a", "b"])
    expect(clip(input().clear()!, view.width, view.height)).toEqual({ x: 488, y: 588, w: 224, h: 24 })
    expect(input().clear()).toBe(null)
  })
}

test("a finger taps within the slop, the pen does not; on a target, that one wins over another's slop", async app => {
  let { input, taps, pen, finger } = await setup(app)
  await finger(150, 180) // 20 px below a
  expect(taps).toEqual(["a"])
  await finger(215, 130) // on b, within a's slop
  expect(taps).toEqual(["a", "b"])
  await finger(150, 190) // past the slop
  await pen([[150, 180]])
  expect(taps).toEqual(["a", "b"])
  expect(input().finished().length).toBe(1)
})

test("the hand that holds the pen taps nothing, down before the pen or after it", async app => {
  let { fake, taps, at, finger } = await setup(app)
  fake.touch([{ id: 7, ...at(150, 130) }])
  fake.pen([at(500, 600)]) // the pen comes in range
  fake.touch([{ id: 7, ...at(150, 130), touching: false }])
  await finger(150, 130)
  expect(taps).toEqual([])
})

test("new targets take the taps, and the server inks around them", async app => {
  let { fake, taps, finger, setTargets } = await setup(app)
  let moved: Target<Id> = { id: "b", rect: { x: 900, y: 900, w: 100, h: 60 } }
  setTargets([moved])
  await app.settle()
  expect(inkArea(fake.sessions[0])).toEqual({ type: "setInk", on: true, area: inkAreaWithout([moved], W, H) })
  await finger(150, 130)
  await finger(950, 930)
  expect(taps).toEqual(["b"])
})

for (let orientation of ["portrait", "landscape"] as const) {
  test(`${orientation}: with an ink area only a stroke that starts there is ink, and targets outside it still tap`, async app => {
    let box = { x: 50, y: 500, w: 800, h: 400 }
    let [area, setArea] = createSignal([box])
    let { fake, input, taps, pen } = await setup(app, orientation, area)
    let view = viewerSize(orientation, W, H)
    let expected = (areas: Rect[]) => ({
      type: "setInk",
      on: true,
      area: inkAreaWithout([A, B], view.width, view.height, 1, areas).map(r => rectToTablet(orientation, r, W, H)),
    })
    expect(inkArea(fake.sessions[0])).toEqual(expected([box]) as never)
    await pen([[500, 300], [500, 600]]) // from outside into the box
    expect(input().finished()).toEqual([])
    expect(input().strokeArea()).toBe(null)
    await pen([[150, 130]])
    expect(taps).toEqual(["a"])
    await pen([[500, 600], [500, 1000]]) // from the box out of it
    expect(input().finished().length).toBe(1)

    let other = { x: 50, y: 250, w: 800, h: 100 }
    setArea([other])
    await app.settle()
    expect(inkArea(fake.sessions[0])).toEqual(expected([other]) as never)
    await pen([[500, 300], [600, 300]])
    expect(input().finished().length).toBe(2)
    input().undo()
    await app.settle()
    expect(input().finished().length).toBe(1)
    expect(input().canRedo()).toBe(true)
  })
}

test("landscape: one of two ink areas is cleared, in the viewer's pixels", async app => {
  let left = { x: 50, y: 500, w: 800, h: 400 }
  let right = { x: 950, y: 500, w: 800, h: 400 }
  let { input, pen } = await setup(app, "landscape", () => [left, right])
  await pen([[100, 600], [300, 600]])
  await pen([[1000, 600], [1200, 600]])
  expect(input().clear(right)).toEqual({ x: 988, y: 588, w: 224, h: 24 })
  await app.settle()
  expect(input().finished().map(c => c.points)).toEqual([[100, 600, 300, 600]])
})

test("cleared mid-stroke, the stroke stays ink where it crosses a target", async app => {
  let { input, taps, pen } = await setup(app)
  await pen([[500, 130], [400, 130]], false)
  input().clear()
  await pen([[150, 130]])
  expect(taps).toEqual([])
  expect(input().finished().length).toBe(1)
})

test("turned mid-stroke, the stroke ends there: no line across the page", async app => {
  let { fake, input, setOrientation } = await setup(app)
  fake.pen([{ x: 500, y: 600, touching: true }, { x: 700, y: 600, touching: true }])
  await app.settle()
  setOrientation("landscape")
  await app.settle()
  fake.pen([{ x: 710, y: 600, touching: true }, { x: 720, y: 600, touching: true }, { x: 720, y: 600 }])
  await app.settle()
  expect(input().finished().map(c => c.points)).toEqual([
    [500, 600, 700, 600],
    [H - 600, 710, H - 600, 720],
  ])
})

test("after a reconnect a finger taps at once, though the new server's clock starts again", async app => {
  let { fake, link, taps, pen, finger } = await setup(app)
  await app.advance(60000)
  await pen([[500, 600], [700, 600]])
  fake.drop()
  await app.until(() => !link.isConnected())
  await app.advance(3000)
  await app.until(() => link.isConnected())
  await finger(150, 130)
  expect(taps).toEqual(["a"])
})

test("unmounted, it listens no more", async app => {
  let { taps, finger, setShown } = await setup(app)
  setShown(false)
  await app.settle()
  await finger(150, 130)
  expect(taps).toEqual([])
})
