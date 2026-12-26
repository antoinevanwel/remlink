import { test, expect, type TestApp } from "@solidrt/test"
import { createTexture, uploadTexture, createMutableTexture, type TextureId } from "@solidrt/core/gpu"
import { rectToTablet, viewerSize, type Orientation } from "../src/orientation.ts"
import { cropGray, ENCODING, rgbaToGray, rotateGrayCounterClockwise, WAVEFORM, type Rect } from "../src/protocol.ts"
import { createTabletLink, sendPixels, sendTexture, type TabletLink } from "../src/solidrt/index.ts"
import { fakeServer, type FakeServerOptions } from "../src/testing.ts"
import { images, inflate } from "./frames.ts"

// A small tablet, so every pixel can be compared.
const W = 8, H = 12

async function setup(app: TestApp, connect = true, options: FakeServerOptions = {}) {
  let fake = fakeServer({ hello: { width: W, height: H }, ...options })
  let link!: TabletLink
  function Harness() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    return <view />
  }
  await app.mount(() => <Harness />)
  if (connect) {
    link.connect()
    await app.until(() => link.isConnected())
  }
  return { fake, link }
}

async function settled<T>(app: TestApp, promise: Promise<T>): Promise<T> {
  let done = false
  promise.then(
    () => (done = true),
    () => (done = true),
  )
  await app.until(() => done)
  return promise
}

/** Premultiplied RGBA, some of it half or fully transparent. */
function picture(width: number, height: number) {
  let data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    let a = [255, 100, 255, 0, 255][i % 5]
    for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.min(a, (i * 37 + k * 50) & 255)
    data[i * 4 + 3] = a
  }
  return { data, width, height }
}

/** The GPU may round a gray to the other side. */
function expectClose(got: Uint8Array, want: ArrayLike<number>) {
  expect(got.length).toBe(want.length)
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThanOrEqual(1)
}

for (let orientation of ["portrait", "landscape"] as Orientation[]) {
  test(`${orientation}: sendPixels sends the gray that the functions in JS make`, async app => {
    let { fake, link } = await setup(app)
    let view = viewerSize(orientation, W, H)
    let page = picture(view.width, view.height)
    let screen = { x: 0, y: 0, w: view.width, h: view.height }
    expect(await settled(app, sendPixels(link, page, screen, { orientation }))).toBe(true)
    let [image] = images(fake.sessions[0])
    expect(image.rect).toEqual({ x: 0, y: 0, w: W, h: H })
    expect(image.encoding).toBe(ENCODING.ZLIB)
    expect(image.waveform).toBe(WAVEFORM.AUTO)
    let gray = rgbaToGray(page.data, view.width, view.height)
    expectClose(await inflate(image), orientation === "landscape" ? rotateGrayCounterClockwise(gray, view.width, view.height) : gray)
  })

  test(`${orientation}: a rect partly off the screen sends the part that is on it`, async app => {
    let { fake, link } = await setup(app)
    let page = picture(6, 5)
    // 2 columns off the left, 1 row off the top.
    let visible: Rect = { x: 0, y: 0, w: 4, h: 4 }
    expect(await settled(app, sendPixels(link, page, { x: -2, y: -1, w: 6, h: 5 }, { orientation, waveform: WAVEFORM.MONO }))).toBe(true)
    let [image] = images(fake.sessions[0])
    expect(image.rect).toEqual(rectToTablet(orientation, visible, W, H))
    expect(image.waveform).toBe(WAVEFORM.MONO)
    let part = cropGray(rgbaToGray(page.data, 6, 5), 6, { x: 2, y: 1, w: 4, h: 4 }).slice()
    expectClose(await inflate(image), orientation === "landscape" ? rotateGrayCounterClockwise(part, 4, 4) : part)
  })
}

test("an image larger than its rect is averaged, not sampled", async app => {
  let { fake, link } = await setup(app)
  // Columns of black and white, one pixel wide: gray at an eighth of the size.
  let data = new Uint8Array(64 * 64 * 4).map((_, i) => (i % 4 === 3 || (i >> 2) % 2 ? 255 : 0))
  expect(await settled(app, sendPixels(link, { data, width: 64, height: 64 }, { x: 0, y: 0, w: 8, h: 8 }))).toBe(true)
  let gray = await inflate(images(fake.sessions[0])[0])
  for (let g of gray) expect(Math.abs(g - 127.5)).toBeLessThanOrEqual(2)
})

test("sendTexture sends the texture as it is at each call, and leaves it to the app", async app => {
  let { fake, link } = await setup(app)
  let gray = (v: number) => new Uint8Array(4 * 4 * 4).map((_, i) => (i % 4 === 3 ? 255 : v))
  let video: TextureId = createMutableTexture(gray(40), 4, 4)
  let rect = { x: 0, y: 0, w: 8, h: 4 }
  let first = sendTexture(link, video, rect, { waveform: WAVEFORM.ANIMATION })
  uploadTexture(video, gray(200))
  expect(await settled(app, first)).toBe(true)
  expect(await settled(app, sendTexture(link, video, rect))).toBe(true)
  let [a, b] = images(fake.sessions[0])
  expect(a.waveform).toBe(WAVEFORM.ANIMATION)
  expectClose(await inflate(a), new Array(32).fill(40))
  expectClose(await inflate(b), new Array(32).fill(200))
})

test("off the screen nothing is sent, and it resolves true", async app => {
  let { fake, link } = await setup(app)
  expect(await settled(app, sendPixels(link, picture(4, 4), { x: W, y: 0, w: 4, h: 4 }))).toBe(true)
  expect(images(fake.sessions[0])).toEqual([])
})

test("without a link, or when it drops, it resolves false", async app => {
  let { fake, link } = await setup(app, false, { ackImages: false })
  let screen = { x: 0, y: 0, w: W, h: H }
  expect(await settled(app, sendPixels(link, picture(W, H), screen))).toBe(false)
  expect(await settled(app, sendTexture(link, createTexture(picture(4, 4).data, 4, 4), screen))).toBe(false)
  link.connect()
  await app.until(() => link.isConnected())
  let sent = sendPixels(link, picture(W, H), screen)
  await app.until(() => images(fake.sessions[0]).length === 1)
  fake.drop()
  expect(await settled(app, sent)).toBe(false)
})
