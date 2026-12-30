import { test, expect, type TestApp } from "@solidrt/test"
import { penToViewer, rectToTablet, viewerSize, type Orientation } from "../src/orientation.ts"
import { WAVEFORM, type PenSample, type Rect } from "../src/protocol.ts"
import { clip } from "../src/rect.ts"
import { createTabletInk, createTabletLink, createTabletMirror, Strokes, type TabletInk, type TabletLink, type TabletMirror } from "../src/solidrt/index.ts"
import { inkBox, type Chunk } from "../src/strokes.ts"
import { fakeServer, type FakeServerOptions } from "../src/testing.ts"
import { grayAt, images, inflate } from "./frames.ts"

const W = 1404
const H = 1872

/** A white page with the pen's ink, mirrored to a fake tablet that is connected. */
async function setup(app: TestApp, orientation: Orientation = "portrait", options: FakeServerOptions = {}) {
  let fake = fakeServer(options)
  let link!: TabletLink
  let mirror!: TabletMirror
  let ink!: TabletInk
  let view = viewerSize(orientation, W, H)
  function Root() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    ink = createTabletInk()
    mirror = createTabletMirror({ link, width: W, height: H, orientation, waveform: WAVEFORM.MONO, ink })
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
  return { fake, ink, draw, pushed, mirror, session }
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

test("undo takes whole strokes away, redo puts them back, and both give the area to push", async app => {
  let { fake, ink, draw, pushed } = await setup(app)
  expect([ink.canUndo(), ink.canRedo(), ink.undo(), ink.redo()]).toEqual([false, false, null, null])
  await draw([[200, 300], [400, 300]])
  // One stroke in three chunks: the width follows the pressure.
  fake.pen([
    { x: 200, y: 600, touching: true, inRange: true, pressure: 0.1 },
    { x: 300, y: 600, touching: true, inRange: true, pressure: 0.5 },
    { x: 400, y: 600, touching: true, inRange: true, pressure: 1 },
    { x: 400, y: 600 },
  ])
  await app.settle()
  let all = ink.finished()
  expect(all.length).toBeGreaterThan(2)
  expect([ink.canUndo(), ink.canRedo()]).toEqual([true, false])

  let area = ink.undo()!
  expect(area).toEqual({ x: 188, y: 588, w: 224, h: 24 })
  let undone = await pushed(area)
  expect(undone.rect).toEqual(area)
  expect(undone.at(300, 600)).toBe(255)
  expect(ink.finished()).toEqual(all.slice(0, 1))
  expect([ink.canUndo(), ink.canRedo()]).toEqual([true, true])

  expect(ink.redo()).toEqual(area)
  expect((await pushed(area)).at(300, 600)).toBe(0)
  expect(ink.finished()).toEqual(all)
  expect(ink.canRedo()).toBe(false)
})

test("undo takes back the eraser, and a new stroke ends what can be redone", async app => {
  let { ink, draw, pushed } = await setup(app)
  await draw([[200, 300], [400, 300]])
  await draw([[300, 250], [300, 350]], { eraser: true })
  expect((await pushed(ink.undo())).at(300, 300)).toBe(0)
  await draw([[200, 900], [400, 900]])
  expect(ink.canRedo()).toBe(false)
  expect(ink.redo()).toBe(null)
  expect(ink.finished().length).toBe(2)
})

test("strokes in one batch are undone one by one; clear ends the history", async app => {
  let { fake, ink } = await setup(app)
  let stroke = (y: number) => [{ x: 100, y, touching: true, inRange: true, pressure: 1 }, { x: 200, y, touching: true, inRange: true, pressure: 1 }, { x: 200, y }]
  fake.pen([100, 200, 300].flatMap(stroke))
  await app.settle()
  ink.undo()
  await app.settle()
  expect(ink.finished().map(c => c.points[1])).toEqual([100, 200])
  ink.clear()
  await app.settle()
  expect([ink.canUndo(), ink.canRedo(), ink.undo(), ink.redo()]).toEqual([false, false, null, null])
})

// Two areas to write in, one above the other.
const TOP = { x: 100, y: 200, w: 800, h: 300 }
const BOTTOM = { x: 100, y: 1000, w: 800, h: 300 }

test("clear with an area removes the strokes that start in it, whole, and no others", async app => {
  let { ink, draw, pushed } = await setup(app)
  await draw([[200, 300], [400, 300]])
  await draw([[200, 1100], [400, 1100]])
  await draw([[600, 1100], [600, 400]]) // from the bottom into the top
  await draw([[800, 400], [800, 1100]]) // from the top into the bottom
  let area = ink.clear(BOTTOM)!
  expect(area).toEqual({ x: 188, y: 388, w: 424, h: 724 })
  let { rect, at } = await pushed(area)
  expect(rect).toEqual(area)
  expect([at(300, 1100), at(600, 700), at(600, 450)]).toEqual([255, 255, 255])
  expect(ink.finished().map(c => c.points)).toEqual([[200, 300, 400, 300], [800, 400, 800, 1100]])
  expect((await pushed()).at(800, 1050)).toBe(0)

  expect(ink.clear(BOTTOM)).toBe(null)
  expect(ink.clear([])).toBe(null)
  // What is left is in the next area, and what is gone is not.
  expect(ink.clear()).toEqual({ x: 188, y: 288, w: 624, h: 824 })
  expect(ink.clear()).toBe(null)
})

test("clear takes more than one area", async app => {
  let { ink, draw } = await setup(app)
  await draw([[200, 300], [400, 300]])
  await draw([[200, 700], [400, 700]])
  await draw([[200, 1100], [400, 1100]])
  expect(ink.clear([TOP, BOTTOM])).toEqual({ x: 188, y: 288, w: 224, h: 824 })
  await app.settle()
  expect(ink.finished().map(c => c.points)).toEqual([[200, 700, 400, 700]])
})

test("the strokes outside a cleared area keep their undo and redo, in order", async app => {
  let { ink, draw } = await setup(app)
  // Top and bottom in turn: 210, 1010, 220, 1020, 230, 1030.
  for (let i of [10, 20, 30]) for (let r of [TOP, BOTTOM]) await draw([[200, r.y + i], [400, r.y + i]])
  for (let i = 0; i < 4; i++) ink.undo() // leaves 210 and 1010
  let ys = async () => {
    await app.settle()
    return ink.finished().map(c => c.points[1])
  }
  // The undone strokes count too: their ink can still be on the tablet.
  expect(ink.clear(BOTTOM)).toEqual({ x: 188, y: 998, w: 224, h: 44 })
  expect(await ys()).toEqual([210])
  expect([ink.canUndo(), ink.canRedo()]).toEqual([true, true])
  ink.redo()
  expect(await ys()).toEqual([210, 220])
  ink.redo()
  expect(await ys()).toEqual([210, 220, 230])
  expect([ink.canRedo(), ink.redo()]).toEqual([false, null])
  for (let left of [[210, 220], [210], []]) {
    ink.undo()
    expect(await ys()).toEqual(left)
  }
  expect([ink.canUndo(), ink.undo()]).toEqual([false, null])
  // An undone stroke stays in the area of a later clear.
  expect(ink.clear()).toEqual({ x: 188, y: 198, w: 224, h: 44 })
})

test("an area cleared mid-stroke leaves a stroke that started outside it", async app => {
  let { ink, draw } = await setup(app)
  await draw([[200, 1100], [400, 1100]])
  await draw([[500, 300], [500, 1100]], {}, false) // now in the bottom
  expect(ink.clear(BOTTOM)).toEqual({ x: 188, y: 1088, w: 224, h: 24 })
  await app.settle()
  expect(ink.live()?.points).toEqual([500, 300, 500, 1100])
  expect(ink.strokeArea()).toEqual({ x: 488, y: 288, w: 24, h: 824 })
  await draw([[600, 1100]])
  expect(ink.finished().map(c => c.points)).toEqual([[500, 300, 500, 1100, 600, 1100]])
  expect(ink.clear()).toEqual({ x: 488, y: 288, w: 124, h: 824 })
})

test("an area cleared mid-stroke clears a stroke that started in it, and the rest of it the next time", async app => {
  let { ink, draw } = await setup(app)
  await draw([[200, 300], [400, 300]])
  await draw([[500, 1100], [500, 700]], {}, false)
  expect(ink.clear(BOTTOM)).toEqual({ x: 488, y: 688, w: 24, h: 424 })
  await app.settle()
  expect(ink.live()).toBe(null)
  expect(ink.clear(BOTTOM)).toBe(null)
  // The rest is all outside the area: the pen-down decides.
  await draw([[500, 600], [500, 550]])
  expect(ink.finished().map(c => c.points)).toEqual([[200, 300, 400, 300], [500, 600, 500, 550]])
  expect(ink.clear(BOTTOM)).toEqual({ x: 488, y: 538, w: 24, h: 174 })
  await app.settle()
  expect(ink.finished().map(c => c.points)).toEqual([[200, 300, 400, 300]])
})

test("clear with a function removes the strokes that it selects, also the undone ones", async app => {
  let { ink, draw } = await setup(app)
  // Two strokes from one point: no area can tell them apart.
  await draw([[200, 300], [400, 300]])
  await draw([[200, 300], [200, 500]])
  await draw([[600, 300], [800, 300]])
  let [first, second, third] = ink.finished()
  ink.undo()
  await app.settle()
  let given: Chunk[][] = []
  let area = ink.clear(chunks => {
    given.push(chunks)
    return chunks.includes(second) || chunks.includes(third)
  })
  // Each stroke once, with the objects of `finished`.
  expect(given.length).toBe(3)
  expect([first, second, third].every((chunk, i) => given[i].length === 1 && given[i][0] === chunk)).toBe(true)
  expect(area).toEqual({ x: 188, y: 288, w: 624, h: 224 })
  await app.settle()
  expect(ink.finished()).toEqual([first])
  expect([ink.canUndo(), ink.canRedo(), ink.redo()]).toEqual([true, false, null])
  expect(ink.clear(() => false)).toBe(null)
  expect(ink.clear()).toEqual({ x: 188, y: 288, w: 224, h: 24 })
})

test("clear with a function gets all chunks of a stroke, and an error in it changes nothing", async app => {
  let { fake, ink, draw } = await setup(app)
  let at = (x: number, pressure: number, touching = true) => ({ x, y: 300, touching, inRange: true, pressure })
  fake.pen([at(200, 0.1), at(300, 0.1), at(400, 1), at(500, 1), at(500, 0, false)])
  await app.settle()
  let all = ink.finished()
  expect(all.length).toBe(2)
  await draw([[200, 700], [400, 700]])
  await draw([[200, 900], [400, 900]])
  ink.undo()
  // The error comes at the undone stroke, after the others are selected.
  expect(() => ink.clear(chunks => {
    if (chunks[0].points[1] === 900) throw new Error("no")
    return true
  })).toThrow("no")
  // The list is the function's own: a change to it does not change the stroke.
  expect(ink.clear(chunks => (chunks.length = 0, false))).toBe(null)
  await app.settle()
  expect(ink.finished().length).toBe(3)
  expect(ink.canRedo()).toBe(true)
  ink.clear(chunks => chunks.includes(all[1])) // the second chunk takes the whole stroke
  await app.settle()
  expect(ink.finished().map(c => c.points)).toEqual([[200, 700, 400, 700]])
})

test("clear with a function gets the chunk in progress, and nothing of a stroke that is already cleared", async app => {
  let { ink, draw } = await setup(app)
  let given: number[][][] = []
  let clear = (result: boolean) => ink.clear(chunks => (given.push(chunks.map(c => c.points)), result))
  await draw([[500, 300], [500, 500]], {}, false)
  expect(clear(false)).toBe(null)
  await app.settle()
  expect(ink.live()?.points).toEqual([500, 300, 500, 500])
  expect(clear(true)).toEqual({ x: 488, y: 288, w: 24, h: 224 })
  expect(given).toEqual([[[500, 300, 500, 500]], [[500, 300, 500, 500]]])
  expect(clear(true)).toBe(null)
  expect(given.length).toBe(2)
  await draw([[500, 600], [500, 700]], {}, false)
  clear(false)
  expect(given[2]).toEqual([[500, 600, 500, 700]])
})

test("undo with the pen down takes the stroke before, and leaves the one in progress", async app => {
  let { ink, draw } = await setup(app)
  await draw([[200, 300], [400, 300]])
  await draw([[200, 600], [400, 600]], {}, false)
  expect(ink.strokeArea()).toEqual({ x: 188, y: 588, w: 224, h: 24 })
  expect(ink.undo()).toEqual({ x: 188, y: 288, w: 224, h: 24 })
  await draw([[500, 600]])
  expect(ink.strokeArea()).toBe(null)
  expect(ink.finished().map(c => c.points)).toEqual([[200, 600, 400, 600, 500, 600]])
})

/** Frames enough for a push to go out, were it not held back. */
async function wait(app: TestApp) {
  for (let i = 0; i < 6; i++) await app.frame()
  await app.settle()
}

test("an area under the pen waits for the lift, the others do not", async app => {
  let { draw, mirror, session } = await setup(app)
  await app.until(() => images(session).length === 1) // the page, at the HELLO
  await app.settle()
  await draw([[200, 300], [400, 300]], {}, false)
  let under = { x: 300, y: 200, w: 200, h: 200 }
  let beside = { x: 1000, y: 1500, w: 100, h: 100 }
  mirror.requestPush(under)
  mirror.requestPush(beside)
  await wait(app)
  expect(images(session).slice(1).map(i => i.rect)).toEqual([beside])
  expect(await mirror.idle()).toBe(false)

  await draw([[450, 300]])
  await app.until(() => images(session).length === 3)
  let image = images(session)[2]
  expect(image.rect).toEqual(under)
  expect(grayAt(image, await inflate(image), 440, 300)).toBe(0) // the whole stroke is in it
  await wait(app)
  expect(await mirror.idle()).toBe(true)
})

test("the whole page waits for the lift too", async app => {
  let { draw, mirror, session } = await setup(app)
  await app.until(() => images(session).length === 1)
  await app.settle()
  await draw([[200, 300], [400, 300]], {}, false)
  mirror.requestPush("all")
  await wait(app)
  expect(images(session).length).toBe(1)
  let beside = { x: 1000, y: 1500, w: 100, h: 100 }
  mirror.requestPush(beside)
  await app.until(() => images(session).length === 2)
  expect(images(session)[1].rect).toEqual(beside)
  await draw([[450, 300]])
  await app.until(() => images(session).length === 3)
  let image = images(session)[2]
  expect(image.rect).toEqual({ x: 0, y: 0, w: W, h: H })
  expect(grayAt(image, await inflate(image), 440, 300)).toBe(0)
})

test("a lift and a pen-down elsewhere in one batch let the area go", async app => {
  let { fake, draw, mirror, session } = await setup(app)
  await app.until(() => images(session).length === 1)
  await app.settle()
  await draw([[200, 300], [400, 300]], {}, false)
  let area = { x: 300, y: 200, w: 200, h: 200 }
  mirror.requestPush(area)
  await wait(app)
  expect(images(session).length).toBe(1)
  fake.pen([{ x: 400, y: 300 }, { x: 1000, y: 1500, touching: true, pressure: 1 }])
  await app.until(() => images(session).length === 2)
  expect(images(session)[1].rect).toEqual(area)
})

test("cleared under the pen, the area goes out at the lift with what came after", async app => {
  let { ink, draw, mirror, session } = await setup(app)
  await app.until(() => images(session).length === 1)
  await app.settle()
  await draw([[200, 300], [400, 300]], {}, false)
  let area = ink.clear()
  mirror.requestPush(area)
  await wait(app)
  expect(images(session).length).toBe(1)
  await draw([[400, 300]]) // lifts where it was
  await app.until(() => images(session).length === 2)
  expect(images(session)[1].rect).toEqual(area as Rect)
})

test("a stroke that comes after the capture but before the send is in the image", async app => {
  let { ink, mirror, session } = await setup(app)
  await app.until(() => images(session).length === 1)
  await app.settle()
  mirror.requestPush("all")
  await app.frame()
  await app.frame() // the capture is made
  expect(images(session).length).toBe(1) // and not sent
  let sample = { t: 0, x: 200, y: 300, pressure: 1, tiltX: 0, tiltY: 0, distance: 0, touching: true, eraser: false, inRange: true, sideButton: false }
  ink.push([sample, { ...sample, x: 400 }, { ...sample, x: 400, touching: false }])
  await app.until(() => images(session).length === 2)
  let image = images(session)[1]
  expect(grayAt(image, await inflate(image), 300, 300)).toBe(0)
  await wait(app)
  expect(images(session).length).toBe(2)
})

test("a stroke that the image wiped on its way is pushed again, alone", async app => {
  let { draw, mirror, session } = await setup(app, "portrait", { ackImages: false })
  await app.until(() => images(session).length === 1) // the page, without the stroke
  await draw([[200, 300], [400, 300]])
  session.ack(images(session)[0].seq)
  await app.until(() => images(session).length === 2)
  let image = images(session)[1]
  expect(image.rect).toEqual({ x: 188, y: 288, w: 224, h: 24 })
  expect(grayAt(image, await inflate(image), 300, 300)).toBe(0)
  session.ack(image.seq)
  await wait(app)
  expect(images(session).length).toBe(2)
  expect(await mirror.idle()).toBe(true)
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
