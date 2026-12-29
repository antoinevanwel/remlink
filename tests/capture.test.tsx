import { test, expect, type TestApp } from "@solidrt/test"
import { createSignal, onCleanup, Show } from "solid-js"
import type { Pixels } from "../src/pixels.ts"
import { createPageCapture, type PageCapture } from "../src/solidrt/index.ts"

/** Runs frames until `promise` settles; its result, or throws its error. */
async function settled<T>(app: TestApp, promise: Promise<T>): Promise<T> {
  let done = false
  let end = () => void (done = true)
  promise.then(end, end)
  await app.until(() => done)
  return promise
}

let at = ({ width, data }: Pixels, x: number, y: number) => Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4))

async function setup(app: TestApp) {
  let [size, setSize] = createSignal({ width: 600, height: 900 })
  let [color, setColor] = createSignal("#ff0000")
  let [shown, setShown] = createSignal(true)
  let page!: PageCapture
  let mounted = 0
  function Content() {
    mounted++
    onCleanup(() => mounted--)
    return <d-rect color={color()} x={500} y={800} w={50} h={40} />
  }
  await app.mount(() => {
    page = createPageCapture(size)
    return (
      <view flex={1}>
        <Show when={shown()}>
          <page.Capture>
            <Content />
          </page.Capture>
        </Show>
      </view>
    )
  })
  return { page: () => page, setSize, setColor, setShown, mounted: () => mounted }
}

test("a capture has the size asked for, in color, transparent where nothing is", async app => {
  let { page, mounted } = await setup(app)
  expect(mounted()).toBe(0)
  let image = await settled(app, page().capture())
  expect([image.width, image.height]).toEqual([600, 900])
  expect(at(image, 510, 810)).toEqual([255, 0, 0, 255])
  expect(at(image, 549, 839)).toEqual([255, 0, 0, 255])
  expect(at(image, 490, 810)).toEqual([0, 0, 0, 0])
  await app.settle()
  expect(mounted()).toBe(0)
})

test("a capture has what was written just before it, and the size of then", async app => {
  let { page, setColor, setSize } = await setup(app)
  setColor("#0000ff")
  setSize({ width: 700, height: 1000 })
  let image = await settled(app, page().capture())
  expect([image.width, image.height]).toEqual([700, 1000])
  expect(at(image, 510, 810)).toEqual([0, 0, 255, 255])
})

test("captures at the same time all get the image", async app => {
  let { page, mounted } = await setup(app)
  let all = await settled(app, Promise.all([page().capture(), page().capture()]))
  for (let image of all) expect(at(image, 510, 810)).toEqual([255, 0, 0, 255])
  await app.settle()
  expect(mounted()).toBe(0)
})

test("a capture without <Capture> rejects", async app => {
  let { page, setShown } = await setup(app)
  setShown(false)
  await app.settle()
  let error = await settled(app, page().capture().catch((e: Error) => e.message))
  expect(error).toContain("mount <Capture>")
})
