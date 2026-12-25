import { test, expect } from "bun:test"
import {
  penToViewer,
  rectToTablet,
  rectToViewer,
  toTablet,
  toViewer,
  touchToViewer,
  viewerSize,
  type Orientation,
} from "../src/orientation.ts"
import { rotateGrayCounterClockwise, type PenSample, type TouchSample } from "../src/protocol.ts"

const W = 1404, H = 1872

test("the viewer's screen is the tablet's, turned for landscape", () => {
  expect(viewerSize("portrait", W, H)).toEqual({ width: W, height: H })
  expect(viewerSize("landscape", W, H)).toEqual({ width: H, height: W })
})

test("landscape puts the tablet's left edge on top and its top edge on the right", () => {
  // Corners: the tablet's top left is the viewer's top right, and so on round.
  expect(toViewer("landscape", 0, 0, W, H)).toEqual([H, 0])
  expect(toViewer("landscape", W, 0, W, H)).toEqual([H, W])
  expect(toViewer("landscape", W, H, W, H)).toEqual([0, W])
  expect(toViewer("landscape", 0, H, W, H)).toEqual([0, 0])
  // A point on the tablet's left edge is on the viewer's top edge.
  expect(toViewer("landscape", 0, 500, W, H)[1]).toBe(0)
  expect(toViewer("portrait", 12.5, 34.25, W, H)).toEqual([12.5, 34.25])
})

test("toTablet undoes toViewer", () => {
  for (let o of ["portrait", "landscape"] as Orientation[]) {
    for (let [x, y] of [[0, 0], [12.5, 1800.0625], [W, H], [700, 3]]) {
      let [vx, vy] = toViewer(o, x, y, W, H)
      expect(toTablet(o, vx, vy, W, H)).toEqual([x, y])
    }
  }
})

test("a pixel's center lands on the center of the pixel grayZlib turns it to", () => {
  // A small tablet, 3 x 2, its landscape view 2 x 3, holding each pixel's index.
  let w = 3, h = 2
  let view = viewerSize("landscape", w, h)
  let viewer = new Uint8Array(view.width * view.height).map((_, i) => i)
  // grayZlib turns the viewer's pixels back into the tablet's.
  let tablet = rotateGrayCounterClockwise(viewer, view.width, view.height)
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      let [vx, vy] = toViewer("landscape", px + 0.5, py + 0.5, w, h)
      expect(tablet[py * w + px]).toBe(viewer[Math.floor(vy) * view.width + Math.floor(vx)])
    }
  }
})

test("rects map to the rects they cover, and back", () => {
  let r = { x: 100, y: 200, w: 300, h: 40 }
  let v = rectToViewer("landscape", r, W, H)
  expect(v).toEqual({ x: H - 240, y: 100, w: 40, h: 300 })
  // Its corners are the mapped corners of r.
  let [ax, ay] = toViewer("landscape", r.x, r.y, W, H)
  let [bx, by] = toViewer("landscape", r.x + r.w, r.y + r.h, W, H)
  expect(v).toEqual({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) })
  expect(rectToTablet("landscape", v, W, H)).toEqual(r)
  // The whole viewer's screen is the whole tablet.
  expect(rectToTablet("landscape", { x: 0, y: 0, w: H, h: W }, W, H)).toEqual({ x: 0, y: 0, w: W, h: H })
  expect(rectToViewer("portrait", r, W, H)).toEqual(r)
  expect(rectToTablet("portrait", r, W, H)).not.toBe(r)
})

function pen(fields: Partial<PenSample>): PenSample {
  return { t: 7, x: 0, y: 0, pressure: 0.5, tiltX: 0, tiltY: 0, distance: 3, touching: true, eraser: false, inRange: true, sideButton: false, ...fields }
}

test("a pen sample's tilt turns with its position", () => {
  let s = pen({ x: 100, y: 200, tiltX: 3000, tiltY: -1000, cancelled: true })
  let v = penToViewer("landscape", s, W, H)
  expect(v).toEqual({ ...s, x: H - 200, y: 100, tiltX: 1000, tiltY: 3000 })
  // The tilt turns as a step of the pen does: one in the tilt's direction.
  let [x0, y0] = toViewer("landscape", s.x, s.y, W, H)
  let [x1, y1] = toViewer("landscape", s.x + s.tiltX, s.y + s.tiltY, W, H)
  expect([x1 - x0, y1 - y0]).toEqual([v.tiltX, v.tiltY])
  expect(Object.is(penToViewer("landscape", pen({ tiltY: 0 }), W, H).tiltX, 0)).toBe(true)
  expect(penToViewer("portrait", s, W, H)).toEqual(s)
})

test("a touch sample keeps everything but its position", () => {
  let s: TouchSample = { t: 9, id: 4, x: 10, y: 20, pressure: 0.25, size: 30, touching: false, cancelled: true }
  expect(touchToViewer("landscape", s, W, H)).toEqual({ ...s, x: H - 20, y: 10 })
  expect(touchToViewer("portrait", s, W, H)).toEqual(s)
})
