import { test, expect, type TestApp } from "@solidrt/test"
import { penToViewer, rectToTablet, viewerSize, type Orientation } from "../src/orientation.ts"
import { WAVEFORM, type PenSample } from "../src/protocol.ts"
import { clip } from "../src/rect.ts"
import { createTabletInk, createTabletLink, createTabletMirror, Strokes, type TabletInk, type TabletLink, type TabletMirror } from "../src/solidrt/index.ts"
import { inkBox } from "../src/strokes.ts"
import { fakeServer } from "../src/testing.ts"
import { grayAt, images, inflate } from "./frames.ts"

const W = 1404
const H = 1872

/** A white page with the pen's ink, mirrored to a fake tablet that is connected. */
async function setup(app: TestApp, orientation: Orientation = "portrait") {
  let fake = fakeServer()
  let link!: TabletLink
  let mirror!: TabletMirror
  let ink!: TabletInk
  let view = viewerSize(orientation, W, H)
  function Root() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    mirror = createTabletMirror({ link, width: W, height: H, orientation, waveform: WAVEFORM.MONO })
    ink = createTabletInk()
    link.onPen(samples => ink.push(samples.map(s => penToViewer(orientation, s, W, H))))
    return (
      <view flex={1}>
        <mirror.Capture>
          <d-rect color="#fff" w={view.width} h={view.height} />
          <Strokes chunks={ink.finished()} />
        </mirror.Capture>
      </view>
    )
  }
  await app.mount(() => <Root />)
  link.connect()
  await app.until(() => link.isConnected())
  let session = fake.sessions.at(-1)!
  /** Draws from the tablet's point to point, and waits until the ink has it. */
  let draw = async (points: [number, number][], more: Partial<PenSample> = {}, lift = true) => {
    let samples: Partial<PenSample>[] = points.map(([x, y]) => ({ x, y, touching: true, inRange: true, pressure: 1, ...more }))
    let [x, y] = points.at(-1)!
    if (lift) samples.push({ x, y, touching: false, inRange: true, ...more, pressure: 0 })
    fake.pen(samples)
    await app.settle()
  }
  /** Pushes an area (default everything) and returns what the tablet got. */
  let pushed = async (area: Parameters<TabletMirror["requestPush"]>[0] = "all") => {
    let n = images(session).length
    mirror.requestPush(area)
    await app.until(() => images(session).length === n + 1)
    let image = images(session)[n]
    let gray = await inflate(image)
    return { rect: image.rect, at: (x: number, y: number) => grayAt(image, gray, x, y) }
  }
  return { fake, ink, draw, pushed }
}

for (let orientation of ["portrait", "landscape"] as const) {
  test(`${orientation}: a stroke lands on the tablet where the pen drew it`, async app => {
    let { ink, draw, pushed } = await setup(app, orientation)
    await draw([[200, 300], [400, 300], [400, 500]])
    expect(ink.finished().length).toBe(1)
    expect(ink.live()).toBe(null)
    let { at } = await pushed()
    for (let [x, y] of [[200, 300], [300, 300], [400, 400], [400, 498]]) expect(at(x, y)).toBe(0)
    for (let [x, y] of [[300, 310], [390, 400], [180, 300], [300, 400]]) expect(at(x, y)).toBe(255)
  })

  test(`${orientation}: clear gives the area of the strokes, and pushing it wipes them`, async app => {
    let { ink, draw, pushed } = await setup(app, orientation)
    await draw([[200, 300], [400, 500]])
    let area = ink.clear()!
    // inkBox reaches 12 px around both ends, on the tablet too.
    expect(clip(rectToTablet(orientation, area, W, H), W, H)).toEqual({ x: 188, y: 288, w: 224, h: 224 })
    let { rect, at } = await pushed(area)
    expect(rect).toEqual({ x: 188, y: 288, w: 224, h: 224 })
    expect(at(300, 400)).toBe(255)
    expect(ink.finished()).toEqual([])
    expect(ink.clear()).toBe(null)
  })
}

test("the eraser takes ink away, 24 px wide", async app => {
  let { draw, pushed } = await setup(app)
  await draw([[200, 300], [400, 300]])
  await draw([[300, 250], [300, 350]], { eraser: true })
  let { at } = await pushed()
  expect(at(300, 300)).toBe(255)
  expect(at(290, 300)).toBe(255)
  expect(at(280, 300)).toBe(0)
  expect(at(320, 300)).toBe(0)
})

test("a stroke in progress is live, not finished; a hover follows it", async app => {
  let { ink, draw } = await setup(app)
  await draw([[200, 300], [400, 300]], {}, false)
  expect(ink.live()?.points).toEqual([200, 300, 400, 300])
  expect(ink.finished()).toEqual([])
  expect(ink.hover()).toBe(null)
  await draw([[400, 320]])
  expect(ink.live()).toBe(null)
  expect(ink.finished().length).toBe(1)
  expect(ink.hover()).toEqual({ x: 400, y: 320, eraser: false })
})

test("cleared mid-stroke, the next area reaches back to where the server's line goes on from", async app => {
  let { ink, draw } = await setup(app)
  await draw([[200, 300], [400, 300]], {}, false)
  ink.clear()
  await app.settle()
  expect(ink.live()).toBe(null)
  expect(ink.clear()).toBe(null)
  await draw([[600, 300]])
  let from = inkBox(400, 300)
  expect(ink.clear()).toEqual({ x: from.x, y: from.y, w: 224, h: 24 })
})

test("batches that come in before a flush all count", async app => {
  let { fake, ink } = await setup(app)
  for (let y of [100, 200, 300]) {
    fake.pen([{ x: 100, y, touching: true, inRange: true, pressure: 1 }, { x: 200, y, touching: true, inRange: true, pressure: 1 }, { x: 200, y }])
  }
  await app.settle()
  expect(ink.finished().map(c => c.points)).toEqual([100, 200, 300].map(y => [100, y, 200, y]))
})

test("a window's Strokes draws the live stroke and a ring at the hover", async app => {
  let chunk = { points: [10, 20, 60, 20], width: 6, eraser: false }
  let root = await app.mount(() => (
    <view flex={1}>
      <d-rect color="#fff" />
      <Strokes chunks={[]} live={chunk} hover={{ x: 100, y: 100, eraser: false }} />
    </view>
  ))
  await app.settle()
  let dark = (x: number, y: number) => root.pixel(x, y)[0] < 200
  expect(dark(30, 20)).toBe(true)
  expect(dark(30, 30)).toBe(false)
  expect(dark(105, 100)).toBe(true) // the ring
  expect(dark(100, 100)).toBe(false) // hollow
})
