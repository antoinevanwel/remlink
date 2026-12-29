import { test, expect, type TestApp } from "@solidrt/test"
import { createSignal, Show } from "solid-js"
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
  region?: Rect
  waveform?: Waveform
  pushOnHello?: boolean
  fake?: FakeServerOptions
}

/**
 * A page mirrored to a fake tablet: white, with a black box the test moves
 * (`setBox`), laid out in the viewer's pixels. The link is made above the
 * mirror, which `setShown(false)` unmounts; `setOrientation` turns it.
 */
async function setup(app: TestApp, box: Rect, options: Setup = {}) {
  let fake = fakeServer(options.fake)
  let [boxNow, setBox] = createSignal(box)
  let [orientation, setOrientation] = createSignal<Orientation>(options.orientation ?? "portrait")
  let [shown, setShown] = createSignal(true)
  let link!: TabletLink
  let mirror!: TabletMirror
  function Page() {
    mirror = createTabletMirror({ link, width: W, height: H, orientation, region: options.region, waveform: options.waveform, pushOnHello: options.pushOnHello })
    return (
      <mirror.Capture>
        <d-rect color="#fff" />
        <d-rect color="#000" x={boxNow().x} y={boxNow().y} w={boxNow().w} h={boxNow().h} />
      </mirror.Capture>
    )
  }
  function Root() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    return (
      <view flex={1}>
        <Show when={shown()}>
          <Page />
        </Show>
      </view>
    )
  }
  await app.mount(() => <Root />)
  let connect = async () => {
    link.connect()
    await app.until(() => link.isConnected())
    return fake.sessions.at(-1)!
  }
  return { fake, link, mirror, setBox, setOrientation, setShown, connect }
}

/** Waits, frames running, until `promise` has settled. */
async function settled<T>(app: TestApp, promise: Promise<T>): Promise<T> {
  let done = false
  promise.then(() => (done = true))
  await app.until(() => done)
  return promise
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
  expect(images(second)[0].rect).toEqual(a)
  second.ack(images(second)[0].seq)
  await app.until(() => images(second).length === 2)
  expect(images(second)[1].rect).toEqual(b)
})

test("areas far apart go out one by one, not as the page between them", async app => {
  let { mirror, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false })
  let session = await connect()
  let a = { x: 0, y: 0, w: 60, h: 40 }
  let b = { x: 1300, y: 1800, w: 60, h: 40 }
  mirror.requestPush(a)
  mirror.requestPush(b)
  expect(await settled(app, mirror.idle())).toBe(true)
  expect(images(session).map(i => i.rect)).toEqual([a, b])
})

test("a mirror with a region sends nothing outside it, and captures only it", async app => {
  // A bar along the bottom of a turned screen, the rest of it the app's.
  let region = { x: 600, y: 1200, w: 520, h: 152 }
  let box = { x: 610, y: 1210, w: 40, h: 20 }
  let { mirror, connect } = await setup(app, box, { orientation: "landscape", region })
  let session = await connect()
  await settled(app, mirror.idle())
  let [image] = images(session)
  expect(image.rect).toEqual(rectToTablet("landscape", region, W, H))
  await expectBlackBox(image, rectToTablet("landscape", box, W, H))
  // A rect reaching past the region is cut to it.
  mirror.requestPush({ x: 0, y: 0, w: 700, h: 1300 })
  await settled(app, mirror.idle())
  expect(images(session)[1].rect).toEqual(rectToTablet("landscape", { x: 600, y: 1200, w: 100, h: 100 }, W, H))
  mirror.requestPush({ x: 0, y: 0, w: 500, h: 500 }) // wholly off it
  await settled(app, mirror.idle())
  expect(images(session).length).toBe(2)
})

test("what a dropped push kept is forgotten when the page turns, not sent turned", async app => {
  let { fake, link, mirror, setOrientation, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false, fake: { ackImages: false } })
  let first = await connect()
  mirror.requestPush({ x: 20, y: 1800, w: 64, h: 64 })
  await app.until(() => images(first).length === 1)
  fake.drop() // before the ACK: kept, as a rect of the portrait page
  await app.until(() => !link.isConnected())
  setOrientation("landscape")
  await app.advance(3000)
  await app.until(() => link.isConnected())
  let second = fake.sessions.at(-1)!
  let b = { x: 300, y: 300, w: 8, h: 8 }
  mirror.requestPush(b)
  await app.until(() => images(second).length === 1)
  expect(images(second)[0].rect).toEqual(rectToTablet("landscape", b, W, H))
})

test("a push that fails after the page turned is not sent turned", async app => {
  let { fake, link, mirror, setOrientation, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false, fake: { ackImages: false } })
  let first = await connect()
  mirror.requestPush({ x: 20, y: 1000, w: 64, h: 64 }) // on the page both ways
  await app.until(() => images(first).length === 1)
  setOrientation("landscape") // while the image is on its way
  await app.settle()
  fake.drop()
  await app.until(() => !link.isConnected())
  await app.advance(3000)
  await app.until(() => link.isConnected())
  let second = fake.sessions.at(-1)!
  let b = { x: 300, y: 300, w: 8, h: 8 }
  mirror.requestPush(b)
  await app.until(() => images(second).length === 1)
  expect(images(second)[0].rect).toEqual(rectToTablet("landscape", b, W, H))
})

test("a push whose page turns while it is captured is dropped", async app => {
  let { mirror, setOrientation, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false })
  let session = await connect()
  mirror.requestPush({ x: 20, y: 1800, w: 64, h: 64 })
  await app.frame() // the push is under way, waiting for the capture
  setOrientation("landscape")
  await settled(app, mirror.idle())
  expect(images(session)).toEqual([])
  // What is asked for under the new layout goes out.
  mirror.requestPush("all")
  await settled(app, mirror.idle())
  expect(images(session).map(i => i.rect)).toEqual([{ x: 0, y: 0, w: W, h: H }])
})

test("unmounted, the mirror sends nothing more and logs nothing", async app => {
  let { mirror, setShown, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false })
  let session = await connect()
  let errors: unknown[][] = []
  let consoleError = console.error
  console.error = (...args: unknown[]) => void errors.push(args)
  try {
    mirror.requestPush("all")
    await app.frame()
    setShown(false)
    await app.settle()
    await settled(app, mirror.idle())
    mirror.requestPush("all")
    await app.settle()
  } finally {
    console.error = consoleError
  }
  expect(images(session)).toEqual([])
  expect(errors).toEqual([])
})

test("idle resolves once what was asked for is drawn, at once when nothing is", async app => {
  let { mirror, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false, fake: { ackImages: false } })
  let session = await connect()
  let now = false
  mirror.idle().then(() => (now = true))
  await Promise.resolve()
  expect(now).toBe(true)

  let done = false
  mirror.requestPush({ x: 0, y: 0, w: 8, h: 8 })
  mirror.idle().then(() => (done = true))
  await app.until(() => images(session).length === 1)
  await app.settle()
  expect(done).toBe(false) // sent, not yet drawn
  session.ack(images(session)[0].seq)
  await app.until(() => done)
})

test("idle tells whether the tablet has drawn what was asked for", async app => {
  let { fake, link, mirror, setOrientation, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false, fake: { ackImages: false } })
  let area = { x: 0, y: 0, w: 8, h: 8 }
  let turnDuringPush = async (what: Rect | "all", to: Orientation) => {
    let n = images(session).length
    mirror.requestPush(what)
    await app.until(() => images(session).length === n + 1)
    let idle = mirror.idle()
    setOrientation(to) // the image is of the page as it was
    await app.settle()
    session.ack(images(session)[n].seq)
    return settled(app, idle)
  }
  expect(await mirror.idle()).toBe(true) // nothing was asked for
  mirror.requestPush(area)
  expect(await settled(app, mirror.idle())).toBe(false) // no link

  let session = await connect()
  mirror.requestPush(area)
  await app.until(() => images(session).length === 1)
  session.ack(images(session)[0].seq)
  expect(await settled(app, mirror.idle())).toBe(true)

  expect(await turnDuringPush(area, "landscape")).toBe(false)
  expect(await turnDuringPush("all", "portrait")).toBe(false)
  mirror.requestPush("all")
  await app.until(() => images(session).length === 4)
  session.ack(images(session)[3].seq)
  expect(await settled(app, mirror.idle())).toBe(true)

  mirror.requestPush(area)
  await app.until(() => images(session).length === 5)
  let dropped = mirror.idle()
  fake.drop()
  await app.until(() => !link.isConnected())
  expect(await settled(app, dropped)).toBe(false)
})

test("a push that fails goes to onError, and its area out with the next", async app => {
  let a = { x: 0, y: 0, w: 8, h: 8 }
  let fail = true
  let errors: string[] = []
  let sent: Rect[] = []
  let link = {
    isConnected: () => true,
    sendImage: async (rect: Rect) => {
      if (fail && rect.x === a.x) throw new Error("no")
      sent.push(rect)
      return true
    },
  }
  let mirror!: TabletMirror
  await app.mount(() => {
    mirror = createTabletMirror({ link, width: W, height: H, onError: e => {
      errors.push(e.message)
      throw e // the app's own mistake: the mirror goes on
    } })
    return (
      <view flex={1}>
        <mirror.Capture>
          <d-rect color="#fff" />
        </mirror.Capture>
      </view>
    )
  })
  let consoleError = console.error
  console.error = () => {}
  try {
    mirror.requestPush(a)
    expect(await settled(app, mirror.idle())).toBe(false)
    expect(errors).toEqual(["no"])
    // An area that keeps failing does not stop the others.
    let b = { x: 1300, y: 1800, w: 8, h: 8 }
    let c = { x: 700, y: 1000, w: 8, h: 8 }
    mirror.requestPush(b)
    await settled(app, mirror.idle())
    mirror.requestPush(c)
    await settled(app, mirror.idle())
    expect(sent).toEqual([b, c])
    expect(errors.length).toBe(3)
    fail = false
    mirror.requestPush(c)
    expect(await settled(app, mirror.idle())).toBe(true)
    expect(sent).toEqual([b, c, a, c])
  } finally {
    console.error = consoleError
  }
})

test("every fresh server gets the whole page, with nothing asked for", async app => {
  let { fake, link, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 })
  let first = await connect()
  await app.until(() => images(first).length === 1)
  fake.drop()
  await app.until(() => !link.isConnected())
  await app.advance(3000)
  await app.until(() => link.isConnected())
  let second = fake.sessions.at(-1)!
  await app.until(() => images(second).length === 1)
  await app.settle()
  expect(images(second).map(i => i.rect)).toEqual([{ x: 0, y: 0, w: W, h: H }])
})

test("mounted on a link that is up, the mirror pushes its page", async app => {
  let { setShown, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 })
  let session = await connect()
  await app.until(() => images(session).length === 1)
  setShown(false)
  await app.settle()
  setShown(true)
  await app.until(() => images(session).length === 2)
  expect(images(session)[1].rect).toEqual({ x: 0, y: 0, w: W, h: H })
})

test("with pushOnHello off, a HELLO sends nothing", async app => {
  let { connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { pushOnHello: false })
  let session = await connect()
  await app.settle()
  expect(images(session)).toEqual([])
})

test("a server that comes up while the old one still holds a push gets the page once that push fails", async app => {
  let { fake, link, connect } = await setup(app, { x: 0, y: 0, w: 10, h: 10 }, { fake: { ackImages: false, exitOnBye: false } })
  let first = await connect()
  await app.until(() => images(first).length === 1) // never ACKed
  link.disconnect()
  link.connect()
  await app.until(() => link.hellos() === 2)
  let second = fake.sessions.at(-1)!
  expect(first.ended).toBe(false)
  await app.advance(2000) // the old session is killed: its push resolves false
  expect(first.ended).toBe(true)
  await app.until(() => images(second).length === 1)
  expect(images(second)[0].rect).toEqual({ x: 0, y: 0, w: W, h: H })
})
