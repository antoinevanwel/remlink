import { test, expect } from "bun:test"
import {
  FrameDecoder,
  HostFrameDecoder,
  encodeAck,
  encodeBye,
  encodeClear,
  encodeHello,
  encodeImage,
  encodePen,
  encodePing,
  encodeSetInk,
  encodePower,
  encodeTouch,
  rgbaToGray,
  rotateGrayCounterClockwise,
  ENCODING,
  FRAME,
  WAVEFORM,
  type HostFrame,
} from "../src/protocol.ts"
import { grayZlib } from "../src/gray-zlib.ts"
import { inflateSync } from "node:zlib"
import { StrokeBuilder, ERASER_WIDTH, type Chunk } from "../src/strokes.ts"
import type { PenSample } from "../src/protocol.ts"

/** Builds device -> PC bytes the way device/src/Wire.cpp writes them. */
function deviceBytes(): Uint8Array {
  let b: number[] = []
  let u8 = (v: number) => b.push(v & 255)
  let u16 = (v: number) => b.push(v & 255, (v >> 8) & 255)
  let u32 = (v: number) => b.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255)
  let frame = (type: number, payload: number[]) => {
    u32(payload.length + 1)
    u8(type)
    b.push(...payload)
  }
  let hello: number[] = [..."RMKD"].map(c => c.charCodeAt(0))
  hello.push(1, 1404 & 255, 1404 >> 8, 1872 & 255, 1872 >> 8)
  hello.push(8, ..."3.29.1.0".split("").map(c => c.charCodeAt(0)), 5, ..."0.1.0".split("").map(c => c.charCodeAt(0)))
  frame(FRAME.HELLO, hello)
  let pen: number[] = []
  let p16 = (v: number) => pen.push(v & 255, (v >> 8) & 255)
  p16(1)
  pen.push(42, 0, 0, 0) // t
  p16(100 * 16) // x
  p16(200 * 16 + 8) // y = 200.5
  p16(4095) // pressure
  p16(-300 & 0xffff) // tiltX
  p16(1200) // tiltY
  pen.push(7, 1 | 2 | 4) // distance, touching + eraser + in range
  frame(FRAME.PEN, pen)
  frame(FRAME.ACK, [9, 0, 0, 0])
  let touch: number[] = []
  let t16 = (v: number) => touch.push(v & 255, (v >> 8) & 255)
  t16(2)
  touch.push(50, 0, 0, 0) // t
  t16(700 * 16) // x
  t16(900 * 16 + 4) // y = 900.25
  touch.push(51, 17, 3, 1) // pressure, size, id, touching
  touch.push(60, 0, 0, 0)
  t16(700 * 16)
  t16(900 * 16 + 4)
  touch.push(0, 0, 3, 0) // the same contact, lifted
  frame(FRAME.TOUCH, touch)
  frame(0x7f, [1, 2, 3]) // a type from a newer server
  return new Uint8Array(b)
}

test("the decoder reads HELLO, PEN, ACK and TOUCH even when split into tiny chunks", () => {
  let bytes = deviceBytes()
  let d = new FrameDecoder()
  let frames = []
  for (let i = 0; i < bytes.length; i += 3) frames.push(...d.push(bytes.subarray(i, i + 3)))
  expect(frames.map(f => f.type)).toEqual(["hello", "pen", "ack", "touch", "unknown"])
  expect(frames[3]).toEqual({
    type: "touch",
    samples: [
      { t: 50, id: 3, x: 700, y: 900.25, pressure: 0.2, size: 17, touching: true },
      { t: 60, id: 3, x: 700, y: 900.25, pressure: 0, size: 0, touching: false },
    ],
  })
  expect(frames[0]).toEqual({ type: "hello", proto: 1, width: 1404, height: 1872, firmware: "3.29.1.0", server: "0.1.0" })
  expect(frames[1]).toEqual({
    type: "pen",
    samples: [{ t: 42, x: 100, y: 200.5, pressure: 1, tiltX: -300, tiltY: 1200, distance: 7, touching: true, eraser: true, inRange: true, sideButton: false }],
  })
  expect(frames[2]).toEqual({ type: "ack", seq: 9 })
})

test("the server-side encoders write those same bytes", () => {
  let bytes = deviceBytes()
  let frames = [
    encodeHello({ proto: 1, width: 1404, height: 1872, firmware: "3.29.1.0", server: "0.1.0" }),
    encodePen([{ t: 42, x: 100, y: 200.5, pressure: 1, tiltX: -300, tiltY: 1200, distance: 7, touching: true, eraser: true, inRange: true, sideButton: false }]),
    encodeAck(9),
    encodeTouch([
      { t: 50, id: 3, x: 700, y: 900.25, pressure: 0.2, size: 17, touching: true },
      { t: 60, id: 3, x: 700, y: 900.25, pressure: 0, size: 0, touching: false },
    ]),
  ]
  let joined = new Uint8Array(frames.reduce((n, f) => n + f.length, 0))
  frames.reduce((o, f) => (joined.set(f, o), o + f.length), 0)
  expect(Array.from(joined)).toEqual(Array.from(bytes.subarray(0, bytes.length - 8))) // all but the unknown frame
})

test("POWER is a frame without a payload", () => {
  expect(Array.from(encodePower())).toEqual([1, 0, 0, 0, 0x05])
  expect(new FrameDecoder().push(encodePower())).toEqual([{ type: "power" }])
})

test("the host-frame decoder reads every PC frame back, however it is chunked", () => {
  let data = new Uint8Array([5, 6, 7, 8, 9, 10])
  let bytes = [
    encodeImage(7, { x: 1, y: 2, w: 3, h: 2 }, data, ENCODING.RAW, WAVEFORM.PEN),
    encodeClear(WAVEFORM.MONO),
    encodeSetInk(true),
    encodeSetInk(false),
    encodeSetInk(true, [{ x: 0, y: 1500, w: 1404, h: 300 }, { x: 9, y: 8, w: 7, h: 6 }]),
    encodePing(),
    encodeBye(),
    new Uint8Array([4, 0, 0, 0, 0x8f, 1, 2, 3]), // a type from a newer PC
  ]
  let stream = new Uint8Array(bytes.reduce((n, b) => n + b.length, 0))
  bytes.reduce((o, b) => (stream.set(b, o), o + b.length), 0)
  let d = new HostFrameDecoder()
  let frames: HostFrame[] = []
  for (let i = 0; i < stream.length; i += 3) frames.push(...d.push(stream.subarray(i, i + 3)))
  expect(frames).toEqual([
    { type: "image", seq: 7, rect: { x: 1, y: 2, w: 3, h: 2 }, encoding: ENCODING.RAW, waveform: WAVEFORM.PEN, data },
    { type: "clear", waveform: WAVEFORM.MONO },
    { type: "setInk", on: true, area: [] },
    { type: "setInk", on: false, area: [] },
    { type: "setInk", on: true, area: [{ x: 0, y: 1500, w: 1404, h: 300 }, { x: 9, y: 8, w: 7, h: 6 }] },
    { type: "ping" },
    { type: "bye" },
    { type: "unknown", code: 0x8f },
  ])
  expect(() => new HostFrameDecoder().push(new Uint8Array([3, 0, 0, 0, FRAME.IMAGE, 1, 2]))).toThrow("short IMAGE frame")
  expect(() => new HostFrameDecoder().push(new Uint8Array([4, 0, 0, 0, FRAME.SET_INK, 1, 1, 0]))).toThrow("short SET_INK frame")
})

test("an IMAGE frame has the layout the server parses", () => {
  let f = encodeImage(7, { x: 1, y: 2, w: 3, h: 4 }, new Uint8Array([5, 6]), ENCODING.ZLIB)
  let v = new DataView(f.buffer)
  expect(v.getUint32(0, true)).toBe(f.length - 4)
  expect(f[4]).toBe(FRAME.IMAGE)
  expect([v.getUint32(5, true), v.getUint16(9, true), v.getUint16(11, true), v.getUint16(13, true), v.getUint16(15, true)]).toEqual([7, 1, 2, 3, 4])
  expect([f[17], f[18], f[19], f[20]]).toEqual([ENCODING.ZLIB, 0, 5, 6])
  expect(encodeImage(7, { x: 1, y: 2, w: 3, h: 4 }, new Uint8Array([5, 6]), ENCODING.ZLIB, WAVEFORM.MONO)[18]).toBe(WAVEFORM.MONO)
})

test("a frame too short for what it announces is an error, not garbage", () => {
  let frame = (type: number, payload: number[]) => new Uint8Array([payload.length + 1, 0, 0, 0, type, ...payload])
  expect(() => new FrameDecoder().push(frame(FRAME.PEN, [2, 0, ...new Array(16).fill(0)]))).toThrow("short PEN frame")
  expect(() => new FrameDecoder().push(frame(FRAME.TOUCH, [1, 0, 0, 0]))).toThrow("short TOUCH frame")
  expect(() => new FrameDecoder().push(frame(FRAME.ACK, [1, 0]))).toThrow("short ACK frame")
  let hello = [..."RMKD"].map(c => c.charCodeAt(0)).concat([2, 0, 0, 0, 0, 4, 51, 46])
  expect(() => new FrameDecoder().push(frame(FRAME.HELLO, hello))).toThrow("short HELLO frame")
})

test("CLEAR carries its waveform", () => {
  expect(Array.from(encodeClear())).toEqual([2, 0, 0, 0, FRAME.CLEAR, WAVEFORM.AUTO])
  expect(Array.from(encodeClear(WAVEFORM.MONO))).toEqual([2, 0, 0, 0, FRAME.CLEAR, WAVEFORM.MONO])
})

test("SET_INK is one byte without rectangles, and lists them otherwise", () => {
  expect(Array.from(encodeSetInk(false))).toEqual([2, 0, 0, 0, FRAME.SET_INK, 0])
  expect(Array.from(encodeSetInk(true))).toEqual([2, 0, 0, 0, FRAME.SET_INK, 1])
  let f = encodeSetInk(true, [{ x: 1, y: 2, w: 3, h: 4 }, { x: 0, y: 1500, w: 1404, h: 300 }])
  let v = new DataView(f.buffer)
  expect([v.getUint32(0, true), f[4], f[5], v.getUint16(6, true)]).toEqual([1 + 3 + 16, FRAME.SET_INK, 1, 2])
  expect([8, 10, 12, 14, 16, 18, 20, 22].map(o => v.getUint16(o, true))).toEqual([1, 2, 3, 4, 0, 1500, 1404, 300])
})

test("grayZlib gives the zlib stream of the page's gray, turned to portrait for a landscape page", async () => {
  // Opaque black, white, mid gray; then a fully transparent pixel, white once composited.
  let rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255])
  expect(Array.from(inflateSync(await grayZlib(rgba, 3, 2)))).toEqual([0, 255, 128, 255, 0, 0])
  expect(Array.from(inflateSync(await grayZlib(rgba, 3, 2, true)))).toEqual([128, 0, 255, 0, 0, 255])
  expect(Array.from(inflateSync(await grayZlib(rgba, 3, 2, "landscape")))).toEqual([128, 0, 255, 0, 0, 255])
  expect(Array.from(inflateSync(await grayZlib(rgba, 3, 2, "portrait")))).toEqual([0, 255, 128, 255, 0, 0])
})

test("premultiplied RGBA becomes gray composited over white", () => {
  let rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 128, 128, 128, 255])
  expect(Array.from(rgbaToGray(rgba, 4, 1))).toEqual([0, 255, 255, 128])
})

function sample(x: number, pressure: number, touching = true, eraser = false): PenSample {
  return { t: 0, x, y: 10, pressure, tiltX: 0, tiltY: 0, distance: 0, touching, eraser, inRange: true, sideButton: false }
}

test("a stroke splits into width chunks that join without gaps", () => {
  let b = new StrokeBuilder()
  let u1 = b.push([sample(0, 0), sample(1, 0), sample(2, 1)])
  expect(u1.finished.length).toBe(1)
  let first: Chunk = u1.finished[0]
  expect(first.width).toBe(2)
  expect(u1.live?.width).toBe(6)
  // The new chunk starts where the old one's last pre-split point was.
  expect(u1.live?.points.slice(0, 2)).toEqual([1, 10])
  let u2 = b.push([sample(3, 1), sample(3, 1, false)])
  expect(u2.live).toBe(null)
  expect(u2.finished[0].points).toEqual([1, 10, 2, 10, 3, 10])
  expect(u2.hover).toEqual({ x: 3, y: 10, eraser: false })
})

test("an eraser stroke is a wide white chunk and a single tap draws a dot", () => {
  let b = new StrokeBuilder()
  let u = b.push([sample(5, 0.5, true, true), sample(5, 0.5, false, true)])
  expect(u.finished).toEqual([{ points: [5, 10, 5, 10], width: ERASER_WIDTH, eraser: true }])
})

test("rotateGrayCounterClockwise turns a landscape capture back into portrait pixels", () => {
  // a b c      c f
  // d e f  ->  b e
  //            a d
  let out = rotateGrayCounterClockwise(new Uint8Array([1, 2, 3, 4, 5, 6]), 3, 2)
  expect(Array.from(out)).toEqual([3, 6, 2, 5, 1, 4])
})
