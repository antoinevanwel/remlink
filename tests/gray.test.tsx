import { test, expect, type TestApp } from "@solidrt/test"
import { createShaderTexture, createTexture, glsl, readTexture, setTargetParams, setTargetSize, type TextureId } from "@solidrt/core/gpu"
import { rectToTablet, viewerSize, type Orientation } from "../src/orientation.ts"
import { cropGray, ENCODING, rgbaToGray, rotateGrayCounterClockwise, WAVEFORM, type Rect } from "../src/protocol.ts"
import { createTabletLink, grayParams, grayShader, graySize, sendGrayTexture, type GrayLayout, type TabletLink } from "../src/solidrt/index.ts"
import { fakeServer, type FakeServer } from "../src/testing.ts"
import { grayAt, images, inflate } from "./frames.ts"

// A gray that tells every pixel of the screen from its neighbors, exact in
// 8 bits: (x + 3y) mod 251, as 0..250 of 255.
const PATTERN = glsl`
float grayAt(ivec2 p) {
  return float((p.x + 3 * p.y) % 251) / 255.0;
}
`
const pattern = (x: number, y: number) => (x + 3 * y) % 251

/** A link to a fake tablet, and a texture of `rect` of PATTERN in `layout`, made in a component body. */
async function setup(app: TestApp, rect: Rect, layout: GrayLayout = "packed") {
  let fake = fakeServer()
  let link!: TabletLink
  let texture!: TextureId
  function Harness() {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {} })
    let size = graySize(rect, layout)
    texture = createShaderTexture(grayShader(PATTERN, layout), size.width, size.height, grayParams(rect), { filter: "nearest" })
    return <view />
  }
  await app.mount(() => <Harness />)
  return { fake, link, texture }
}

/** Waits, frames running, for what `promise` settles to. */
async function settled<T>(app: TestApp, promise: Promise<T>): Promise<T> {
  let done = false
  promise.then(
    () => (done = true),
    () => (done = true),
  )
  await app.until(() => done)
  return promise
}

async function connected(app: TestApp, fake: FakeServer, link: TabletLink) {
  link.connect()
  await app.until(() => link.isConnected())
  return fake.sessions[0]
}

/** Every pixel of `rect` in what the tablet got is the screen's own. */
async function expectPattern(image: ReturnType<typeof images>[number], rect: Rect) {
  expect(image.rect).toEqual(rect)
  let gray = await inflate(image)
  expect(gray.length).toBe(rect.w * rect.h)
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) expect(grayAt(image, gray, x, y)).toBe(pattern(x, y))
  }
}

test("a packed texture goes to its rect, holding that rect of the screen", async app => {
  let rect = { x: 12, y: 20, w: 16, h: 3 }
  let { fake, link, texture } = await setup(app, rect)
  let session = await connected(app, fake, link)
  expect(await settled(app, sendGrayTexture(link, texture, rect, WAVEFORM.ANIMATION))).toBe(true)
  let [image] = images(session)
  expect(image.encoding).toBe(ENCODING.ZLIB)
  expect(image.waveform).toBe(WAVEFORM.ANIMATION)
  await expectPattern(image, rect)
})

test("a rect whose width is not a multiple of 4 is sent without the padding of its last texel", async app => {
  let rect = { x: 5, y: 7, w: 10, h: 4 }
  expect(graySize(rect)).toEqual({ width: 3, height: 4 })
  let { fake, link, texture } = await setup(app, rect)
  let session = await connected(app, fake, link)
  expect(await settled(app, sendGrayTexture(link, texture, rect))).toBe(true)
  let [image] = images(session)
  expect(image.waveform).toBe(WAVEFORM.AUTO)
  await expectPattern(image, rect)
})

test("a texture follows its rect when resized and given the rect's params", async app => {
  let { fake, link, texture } = await setup(app, { x: 0, y: 0, w: 8, h: 8 })
  let session = await connected(app, fake, link)
  let moved = { x: 1397, y: 1860, w: 7, h: 12 }
  let size = graySize(moved)
  setTargetSize(texture, size.width, size.height)
  setTargetParams(texture, grayParams(moved))
  expect(await settled(app, sendGrayTexture(link, texture, moved))).toBe(true)
  await expectPattern(images(session)[0], moved)
})

test("plain, the same source is the rect in gray, a pixel a texel", async app => {
  let rect = { x: 30, y: 2, w: 5, h: 2 }
  let { texture } = await setup(app, rect, "plain")
  await app.frame()
  let { width, height, data } = readTexture(texture)
  expect([width, height]).toEqual([5, 2])
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 5; x++) {
      let i = (y * 5 + x) * 4
      let g = pattern(rect.x + x, rect.y + y)
      expect([...data.subarray(i, i + 4)]).toEqual([g, g, g, 255])
    }
  }
})

test("a texture of another size than the rect's is refused", async app => {
  let { fake, link, texture } = await setup(app, { x: 0, y: 0, w: 8, h: 4 })
  let session = await connected(app, fake, link)
  let sent = settled(app, sendGrayTexture(link, texture, { x: 0, y: 0, w: 12, h: 4 }))
  await expect(sent).rejects.toThrow("is 3x4 texels, not 2x4")
  expect(images(session)).toEqual([])
})

test("without a link nothing is sent, and it resolves false", async app => {
  let rect = { x: 0, y: 0, w: 4, h: 1 }
  let { fake, link, texture } = await setup(app, rect)
  expect(await settled(app, sendGrayTexture(link, texture, rect))).toBe(false)
  expect(fake.sessions).toEqual([])
})

const PAGE = glsl`
uniform sampler2D uPage;
uniform vec2 uPageSize;
float grayAt(ivec2 p) {
  return grayOf(texture(uPage, viewerAt(p) / uPageSize));
}
`

// The tablet is 8 x 12 here. The rect is the viewer's, off the origin.
for (let [orientation, part] of [
  ["portrait", { x: 2, y: 3, w: 4, h: 7 }],
  ["landscape", { x: 3, y: 2, w: 7, h: 4 }],
] as [Orientation, Rect][]) {
  test(`${orientation}: grayOf and viewerAt make the gray that rgbaToGray and the quarter turn make`, async app => {
    let W = 8, H = 12
    let view = viewerSize(orientation, W, H)
    // Premultiplied, some of it half or fully transparent.
    let rgba = new Uint8Array(W * H * 4)
    for (let i = 0; i < W * H; i++) {
      let a = [255, 100, 255, 0, 255][i % 5]
      for (let k = 0; k < 3; k++) rgba[i * 4 + k] = Math.min(a, (i * 37 + k * 50) & 255)
      rgba[i * 4 + 3] = a
    }
    let gray = rgbaToGray(rgba, view.width, view.height)
    if (orientation === "landscape") gray = rotateGrayCounterClockwise(gray, view.width, view.height)
    let rect = rectToTablet(orientation, part, W, H)
    expect(rect.w).toBe(4)
    let texture!: TextureId
    function Harness() {
      let page = createTexture(rgba, view.width, view.height, { filter: "nearest" })
      let size = graySize(rect)
      let params = { ...grayParams(rect, { orientation, height: H }), uPageSize: [view.width, view.height] }
      texture = createShaderTexture(grayShader(PAGE), size.width, size.height, params, { textures: { uPage: page }, filter: "nearest" })
      return <view />
    }
    await app.mount(() => <Harness />)
    await app.frame()
    let got = readTexture(texture).data
    let want = cropGray(gray, W, rect)
    expect(got.length).toBe(want.length)
    // The GPU may round a gray to the other side.
    for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThanOrEqual(1)
  })
}

test("without a view, viewerAt is portrait", async app => {
  let texture!: TextureId
  let rect = { x: 4, y: 2, w: 4, h: 1 }
  function Harness() {
    let source = glsl`float grayAt(ivec2 p) { return (viewerAt(p).x + 10.0 * viewerAt(p).y) / 255.0; }`
    texture = createShaderTexture(grayShader(source), 1, 1, grayParams(rect), { filter: "nearest" })
    return <view />
  }
  await app.mount(() => <Harness />)
  await app.frame()
  // The centers: x + 0.5 + 10 (y + 0.5) = x + 25.5, rounded either way.
  let got = [...readTexture(texture).data]
  got.forEach((g, i) => expect(Math.abs(g - (4 + i + 25.5))).toBeLessThanOrEqual(0.5))
})
