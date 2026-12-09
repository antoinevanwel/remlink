import { test, expect } from "bun:test"
import { FrameDecoder, encodeImage, rgbaToGray, rotateGrayCounterClockwise, ENCODING, FRAME, WAVEFORM } from "../src/protocol.ts"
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
  return new Uint8Array(b)
}

test("the decoder reads HELLO, PEN and ACK even when split into tiny chunks", () => {
  let bytes = deviceBytes()
  let d = new FrameDecoder()
  let frames = []
  for (let i = 0; i < bytes.length; i += 3) frames.push(...d.push(bytes.subarray(i, i + 3)))
  expect(frames.map(f => f.type)).toEqual(["hello", "pen", "ack"])
  expect(frames[0]).toEqual({ type: "hello", proto: 1, width: 1404, height: 1872, firmware: "3.29.1.0", agent: "0.1.0" })
  expect(frames[1]).toEqual({
    type: "pen",
    samples: [{ t: 42, x: 100, y: 200.5, pressure: 1, tiltX: -300, tiltY: 1200, distance: 7, touching: true, eraser: true, inRange: true, sideButton: false }],
  })
  expect(frames[2]).toEqual({ type: "ack", seq: 9 })
})

test("an IMAGE frame has the layout the agent parses", () => {
  let f = encodeImage(7, { x: 1, y: 2, w: 3, h: 4 }, new Uint8Array([5, 6]), ENCODING.ZLIB)
  let v = new DataView(f.buffer)
  expect(v.getUint32(0, true)).toBe(f.length - 4)
  expect(f[4]).toBe(FRAME.IMAGE)
  expect([v.getUint32(5, true), v.getUint16(9, true), v.getUint16(11, true), v.getUint16(13, true), v.getUint16(15, true)]).toEqual([7, 1, 2, 3, 4])
  expect([f[17], f[18], f[19], f[20]]).toEqual([ENCODING.ZLIB, 0, 5, 6])
  expect(encodeImage(7, { x: 1, y: 2, w: 3, h: 4 }, new Uint8Array([5, 6]), ENCODING.ZLIB, WAVEFORM.MONO)[18]).toBe(WAVEFORM.MONO)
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
