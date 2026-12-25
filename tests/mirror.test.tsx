import { test, expect, type TestApp } from "@solidrt/test"
import { createEffect, createSignal } from "solid-js"
import { rectToTablet, viewerSize, type Orientation } from "../src/orientation.ts"
import { WAVEFORM, type Rect, type Waveform } from "../src/protocol.ts"
import { union } from "../src/rect.ts"
import { createTabletLink, createTabletMirror, type TabletLink, type TabletMirror } from "../src/solidrt/index.ts"
import { fakeServer, type FakeServerOptions } from "../src/testing.ts"
import { grayAt, images, inflate, type Image } from "./frames.ts"

const W = 1404
const H = 1872

type Setup = {
  orientation?: Orientation
  waveform?: Waveform
  /** Push the whole screen at every HELLO, as an app does (default true). */
  pushOnHello?: boolean
  fake?: FakeServerOptions
}

/**
 * A page mirrored to a fake tablet: white, with a black box the test moves
 * (`setBox`), laid out in the viewer's pixels.
 */
async function setup(app: TestApp, box: Rect, options: Setup = {}) {
  let fake = fakeServer(options.fake)
  let [boxNow, setBox] = createSignal(box)
  let link!: TabletLink
  let mirror!: TabletMirror
  function Page() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    mirror = createTabletMirror({ link, width: W, height: H, orientation: options.orientation, waveform: options.waveform })
    if (options.pushOnHello !== false) {
      createEffect(
        () => link.hellos(),
        n => {
          if (n > 0) mirror.requestPush("all")
        },
      )
    }
    return (
      <mirror.Capture>
        <d-rect color="#fff" />
        <d-rect color="#000" x={boxNow().x} y={boxNow().y} w={boxNow().w} h={boxNow().h} />
      </mirror.Capture>
    )
  }
  await app.mount(() => <Page />)
  let connect = async () => {
    link.connect()
    await app.until(() => link.isConnected())
    return fake.sessions.at(-1)!
  }
  return { fake, link, mirror, setBox, connect }
}

/** `r` is black in what the tablet got, and the pixels around it white (tablet pixels). */
async function expectBlackBox(image: Image, r: Rect) {
  let gray = await inflate(image)
  expect(gray.length).toBe(image.rect.w * image.rect.h)
  let at = (x: number, y: number) => grayAt(image, gray, x, y)
  for (let [x, y] of [
    [r.x, r.y],
    [r.x + r.w - 1, r.y],
    [r.x, r.y + r.h - 1],
    [r.x + r.w - 1, r.y + r.h - 1],
  ]) {
    expect(at(x, y)).toBe(0)
  }
  for (let [x, y] of [
    [r.x - 1, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y - 1],
    [r.x, r.y + r.h],
  ]) {
    expect(at(x, y)).toBe(255)
  }
}

test("at a HELLO the whole page goes to the tablet, in grays by default", async app => {
  let box = { x: 100, y: 200, w: 50, h: 30 }
  let { fake, mirror, connect } = await setup(app, box)
  // Nothing is sent while the link is down.
  mirror.requestPush({ x: 0, y: 0, w: 10, h: 10 })
  await app.settle()
  expect(fake.sessions).toEqual([])

  let session = await connect()
  await app.until(() => images(session).length === 1)
  let [image] = images(session)
  expect(image.rect).toEqual({ x: 0, y: 0, w: W, h: H })
  expect(image.waveform).toBe(WAVEFORM.AUTO)
  await expectBlackBox(image, box)
  await app.settle()
  expect(images(session).length).toBe(1)
})

test("a dirty rect is pushed alone, in the waveform asked for", async app => {
  let box = { x: 100, y: 200, w: 50, h: 30 }
  let { mirror, setBox, connect } = await setup(app, box, { waveform: WAVEFORM.MONO })
  let session = await connect()
  await app.until(() => images(session).length === 1)

  let moved = { x: 133, y: 210, w: 50, h: 30 }
  setBox(moved)
  let dirty = union(box, moved)!
  expect(dirty.w % 4).not.toBe(0)
  mirror.requestPush(dirty)
  await app.until(() => images(session).length === 2)
  let image = images(session)[1]
  expect(image.rect).toEqual(dirty)
  expect(image.waveform).toBe(WAVEFORM.MONO)
  let gray = await inflate(image)
  expect(grayAt(image, gray, box.x, box.y)).toBe(255) // where the box was
  expect(grayAt(image, gray, moved.x, moved.y)).toBe(0)
  expect(grayAt(image, gray, moved.x + moved.w - 1, moved.y + moved.h - 1)).toBe(0)
})

test("turned, the page is laid out in the viewer's pixels and lands turned on the tablet", async app => {
  let view = viewerSize("landscape", W, H)
  expect(view).toEqual({ width: H, height: W })
  let box = { x: 1500, y: 40, w: 120, h: 60 } // near the viewer's top right: the tablet's top left
  let { mirror, setBox, connect } = await setup(app, box, { orientation: "landscape" })
  let session = await connect()
  await app.until(() => images(session).length === 1)
  let [image] = images(session)
  expect(image.rect).toEqual({ x: 0, y: 0, w: W, h: H })
  await expectBlackBox(image, rectToTablet("landscape", box, W, H))

  // A dirty rect in the viewer's pixels goes out at rectToTablet of it.
  let moved = { x: 1700, y: 300, w: 77, h: 41 }
  setBox(moved)
  mirror.requestPush(moved)
  await app.until(() => images(session).length === 2)
  let second = images(session)[1]
  expect(second.rect).toEqual(rectToTablet("landscape", moved, W, H))
  let gray = await inflate(second)
  expect(gray.every(g => g === 0)).toBe(true)
})

test("a rect off the page is clipped to it, and one wholly off it sends nothing", async app => {
  let { mirror, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false })
  let session = await connect()
  mirror.requestPush({ x: W - 5.5, y: -3, w: 20, h: 10.2 })
  await app.until(() => images(session).length === 1)
  expect(images(session)[0].rect).toEqual({ x: W - 6, y: 0, w: 6, h: 8 })
  mirror.requestPush({ x: W, y: 0, w: 10, h: 10 })
  mirror.requestPush(null)
  await app.settle()
  expect(images(session).length).toBe(1)
})

test("pushes asked for while one is in flight go out as one, once it is drawn", async app => {
  let { mirror, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false, fake: { ackImages: false } })
  let session = await connect()
  let a = { x: 0, y: 0, w: 8, h: 8 }
  mirror.requestPush(a)
  await app.until(() => images(session).length === 1)
  let c = { x: 100, y: 100, w: 4, h: 4 }
  let d = { x: 300, y: 50, w: 4, h: 4 }
  mirror.requestPush(c)
  mirror.requestPush(d)
  await app.settle()
  expect(images(session).length).toBe(1)
  session.ack(images(session)[0].seq)
  await app.until(() => images(session).length === 2)
  expect(images(session)[1].rect).toEqual(union(c, d))
})

test("a push the link drops is kept, and goes out with the next", async app => {
  let { fake, link, mirror, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false, fake: { ackImages: false } })
  let first = await connect()
  let a = { x: 20, y: 20, w: 8, h: 8 }
  mirror.requestPush(a)
  await app.until(() => images(first).length === 1)
  fake.drop() // before the ACK: not known to be drawn
  await app.until(() => !link.isConnected())
  await app.advance(3000)
  await app.until(() => link.isConnected())
  let second = fake.sessions.at(-1)!
  let b = { x: 600, y: 900, w: 8, h: 8 }
  mirror.requestPush(b)
  await app.until(() => images(second).length === 1)
  expect(images(second)[0].rect).toEqual(union(a, b))
})
