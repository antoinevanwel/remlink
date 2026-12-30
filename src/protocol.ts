/**
 * The sample types, the constants, the gray conversion and the frame codecs.
 * Most apps do not use the codecs, because `createLink` uses them.
 * @module
 */

// The remlink wire protocol (docs/protocol.md is the spec; keep
// device/src/protocol.h in step): the PC's encoders and FrameDecoder, and
// for tests and fakes the server's side, its encoders and HostFrameDecoder.
// Uses Uint8Array, DataView, TextEncoder and TextDecoder.

/**
 * The protocol version of these sources. Version 2 added TOUCH. Version 3
 * added the rectangles of SET_INK. Version 4 sends the pen samples before an
 * ACK. Version 5 added POWER.
 */
export const PROTOCOL_VERSION = 5

/** The type byte of each frame. */
export const FRAME = {
  HELLO: 0x01,
  PEN: 0x02,
  ACK: 0x03,
  TOUCH: 0x04,
  POWER: 0x05,
  IMAGE: 0x81,
  CLEAR: 0x82,
  SET_INK: 0x83,
  BYE: 0x84,
  PING: 0x85,
} as const

/** The maximum length of a frame, in bytes. */
export const MAX_FRAME = 16 << 20
/** The number of position steps in a pixel, in PEN and TOUCH frames. */
export const SUBPIXEL = 16
/** The maximum pressure in a PEN frame. */
export const MAX_PRESSURE = 4095
/** The maximum pressure in a TOUCH frame. */
export const MAX_TOUCH_PRESSURE = 255

/** The flags byte of a PEN sample; a TOUCH sample has TOUCHING alone. */
const FLAG = { TOUCHING: 1, ERASER: 2, IN_RANGE: 4, SIDE_BUTTON: 8 } as const
const PEN_SAMPLE_BYTES = 16
const TOUCH_SAMPLE_BYTES = 12

/** How the data of an IMAGE is compressed: not at all, or with zlib. */
export const ENCODING = { RAW: 0, ZLIB: 1 } as const
/** A value of {@link ENCODING}. */
export type Encoding = (typeof ENCODING)[keyof typeof ENCODING]

/**
 * How the tablet refreshes the area of an IMAGE, or the screen of a CLEAR.
 *
 * `AUTO` refreshes in grays. It is the default. The other values use a fast
 * mode that shows only black and white, for video or animation. About 1 s
 * after the last image, the area goes back to grays. This also removes the
 * ghost images of the fast mode.
 */
export const WAVEFORM = { AUTO: 0, ANIMATION: 1, MONO: 2, PEN: 3 } as const
/** A value of {@link WAVEFORM}. */
export type Waveform = (typeof WAVEFORM)[keyof typeof WAVEFORM]

/** A rectangle of the screen, in screen pixels. */
export type Rect = { x: number; y: number; w: number; h: number }

/** The first frame of a server. Touch input needs `proto` 2 or later. Ink rectangles need `proto` 3 or later. The option `ink` of a mirror needs `proto` 4 or later. The power button needs `proto` 5 or later. */
export type Hello = {
  type: "hello"
  /** The protocol version of the server. */
  proto: number
  /** The width of the screen, in pixels. */
  width: number
  /** The height of the screen, in pixels. */
  height: number
  /** The firmware version of the tablet. */
  firmware: string
  /** The version of the server. */
  server: string
}

/** One report of the pen. */
export type PenSample = {
  /** Time in ms from the start of the server. */
  t: number
  /** Position in screen pixels, with fractions. */
  x: number
  /** Position in screen pixels, with fractions. */
  y: number
  /** 0 to 1. */
  pressure: number
  /** -9000 to 9000. */
  tiltX: number
  /** -9000 to 9000. */
  tiltY: number
  /** The hover distance, 0 to 255. */
  distance: number
  /** The pen is on the screen. */
  touching: boolean
  /** The eraser end is in use. */
  eraser: boolean
  /** The pen is on or near the screen. */
  inRange: boolean
  /** The side button is pressed. */
  sideButton: boolean
  /**
   * The stroke ended without a lift, because the link dropped or disconnected.
   * It is not a tap. The link sets this field, not the server.
   */
  cancelled?: true
}

/**
 * One report of one contact on the touchscreen: a finger, or a hand that rests
 * on the screen. All samples of a contact have the same `id`. In the last
 * sample, `touching` is `false`.
 */
export type TouchSample = {
  /** Time in ms from the start of the server. It is the same clock as in {@link PenSample}. */
  t: number
  /**
   * Identifies the contact while it is down. After the lift, a new contact can
   * get the same `id`.
   */
  id: number
  /**
   * Position in screen pixels, with fractions. In the last sample, it is the
   * position of the lift.
   */
  x: number
  y: number
  /** 0 to 1. It is 0 in the last sample. */
  pressure: number
  /**
   * The longer axis of the contact, 0 to 255, in units of the touchscreen. It
   * is 0 in the last sample.
   */
  size: number
  /** `false` in the last sample of a contact. */
  touching: boolean
  /**
   * The contact ended without a lift, so it is not a tap. The link dropped or
   * disconnected, or `PalmFilter` found that the contact is the hand. The
   * server never sets this field.
   */
  cancelled?: true
}

/** A frame from the server to the computer, as {@link FrameDecoder} reads it. */
export type DeviceFrame =
  | Hello
  | { type: "pen"; samples: PenSample[] }
  | { type: "touch"; samples: TouchSample[] }
  | { type: "ack"; seq: number }
  | { type: "power" }
  | { type: "unknown"; code: number }

/** A frame from the computer to the server, as {@link HostFrameDecoder} reads it. */
export type HostFrame =
  | { type: "image"; seq: number; rect: Rect; encoding: Encoding; waveform: Waveform; data: Uint8Array }
  | { type: "clear"; waveform: Waveform }
  | { type: "setInk"; on: boolean; area: Rect[] }
  | { type: "bye" }
  | { type: "ping" }
  | { type: "unknown"; code: number }

const textDecoder = new TextDecoder()
const textEncoder = new TextEncoder()

/** Splits a byte stream into frames, `parse` turning each one's type and payload into a value. */
class FrameReader<F> {
  private buf = new Uint8Array(64 * 1024)
  private len = 0

  private parse: (type: number, payload: Uint8Array) => F

  constructor(parse: (type: number, payload: Uint8Array) => F) {
    this.parse = parse
  }

  /** Takes the next bytes. Returns the frames that are complete. */
  push(chunk: Uint8Array): F[] {
    this.append(chunk)
    let frames: F[] = []
    let off = 0
    let view = new DataView(this.buf.buffer, this.buf.byteOffset, this.len)
    while (this.len - off >= 5) {
      let n = view.getUint32(off, true)
      if (n === 0 || n > MAX_FRAME) throw new Error(`remlink: bad frame length ${n}`)
      if (this.len - off - 4 < n) break
      frames.push(this.parse(this.buf[off + 4], this.buf.subarray(off + 5, off + 4 + n)))
      off += 4 + n
    }
    if (off > 0) {
      this.buf.copyWithin(0, off, this.len)
      this.len -= off
    }
    return frames
  }

  private append(chunk: Uint8Array) {
    if (this.len + chunk.length > this.buf.length) {
      let next = new Uint8Array(Math.max(this.buf.length * 2, this.len + chunk.length))
      next.set(this.buf.subarray(0, this.len))
      this.buf = next
    }
    this.buf.set(chunk, this.len)
    this.len += chunk.length
  }
}

/** Reads the frames that the server writes to its stdout. */
export class FrameDecoder extends FrameReader<DeviceFrame> {
  constructor() {
    super(parseDeviceFrame)
  }
}

/**
 * Reads the frames that the computer writes to the stdin of the server. Use it
 * for tests and fake servers.
 */
export class HostFrameDecoder extends FrameReader<HostFrame> {
  constructor() {
    super(parseHostFrame)
  }
}

/** The sample count of a PEN or TOUCH payload, having checked that it holds them all. */
function sampleCount(name: string, p: Uint8Array, v: DataView, sampleBytes: number): number {
  let count = p.length >= 2 ? v.getUint16(0, true) : 0
  if (p.length < 2 + count * sampleBytes) throw new Error(`remlink: short ${name} frame (${p.length} bytes)`)
  return count
}

function parseDeviceFrame(type: number, p: Uint8Array): DeviceFrame {
  let v = new DataView(p.buffer, p.byteOffset, p.byteLength)
  switch (type) {
    case FRAME.HELLO: {
      let magic = textDecoder.decode(p.subarray(0, 4))
      if (magic !== "RMKD") throw new Error(`remlink: bad HELLO magic ${JSON.stringify(magic)}`)
      // Two strings follow the fixed part, each a length byte and its bytes.
      let off = 9
      let string = () => {
        if (off >= p.length || off + 1 + p[off] > p.length) throw new Error(`remlink: short HELLO frame (${p.length} bytes)`)
        let s = textDecoder.decode(p.subarray(off + 1, off + 1 + p[off]))
        off += 1 + p[off]
        return s
      }
      let firmware = string()
      let server = string()
      return { type: "hello", proto: p[4], width: v.getUint16(5, true), height: v.getUint16(7, true), firmware, server }
    }
    case FRAME.PEN: {
      let count = sampleCount("PEN", p, v, PEN_SAMPLE_BYTES)
      let samples: PenSample[] = new Array(count)
      for (let i = 0; i < count; i++) {
        let o = 2 + i * PEN_SAMPLE_BYTES
        let flags = p[o + 15]
        samples[i] = {
          t: v.getUint32(o, true),
          x: v.getUint16(o + 4, true) / SUBPIXEL,
          y: v.getUint16(o + 6, true) / SUBPIXEL,
          pressure: v.getUint16(o + 8, true) / MAX_PRESSURE,
          tiltX: v.getInt16(o + 10, true),
          tiltY: v.getInt16(o + 12, true),
          distance: p[o + 14],
          touching: (flags & FLAG.TOUCHING) !== 0,
          eraser: (flags & FLAG.ERASER) !== 0,
          inRange: (flags & FLAG.IN_RANGE) !== 0,
          sideButton: (flags & FLAG.SIDE_BUTTON) !== 0,
        }
      }
      return { type: "pen", samples }
    }
    case FRAME.TOUCH: {
      let count = sampleCount("TOUCH", p, v, TOUCH_SAMPLE_BYTES)
      let samples: TouchSample[] = new Array(count)
      for (let i = 0; i < count; i++) {
        let o = 2 + i * TOUCH_SAMPLE_BYTES
        samples[i] = {
          t: v.getUint32(o, true),
          x: v.getUint16(o + 4, true) / SUBPIXEL,
          y: v.getUint16(o + 6, true) / SUBPIXEL,
          pressure: p[o + 8] / MAX_TOUCH_PRESSURE,
          size: p[o + 9],
          id: p[o + 10],
          touching: (p[o + 11] & FLAG.TOUCHING) !== 0,
        }
      }
      return { type: "touch", samples }
    }
    case FRAME.ACK:
      if (p.length < 4) throw new Error(`remlink: short ACK frame (${p.length} bytes)`)
      return { type: "ack", seq: v.getUint32(0, true) }
    case FRAME.POWER:
      return { type: "power" }
    default:
      return { type: "unknown", code: type }
  }
}

function short(name: string, p: Uint8Array): Error {
  return new Error(`remlink: short ${name} frame (${p.length} bytes)`)
}

function parseHostFrame(type: number, p: Uint8Array): HostFrame {
  let v = new DataView(p.buffer, p.byteOffset, p.byteLength)
  let rect = (o: number): Rect => ({ x: v.getUint16(o, true), y: v.getUint16(o + 2, true), w: v.getUint16(o + 4, true), h: v.getUint16(o + 6, true) })
  switch (type) {
    case FRAME.IMAGE:
      if (p.length < 14) throw short("IMAGE", p)
      return {
        type: "image",
        seq: v.getUint32(0, true),
        rect: rect(4),
        encoding: p[12] as Encoding,
        waveform: p[13] as Waveform,
        // A copy: the decoder reuses its buffer.
        data: p.slice(14),
      }
    case FRAME.CLEAR:
      // An empty CLEAR is the default refresh, as the server reads it.
      return { type: "clear", waveform: (p[0] ?? WAVEFORM.AUTO) as Waveform }
    case FRAME.SET_INK: {
      if (p.length < 1) throw short("SET_INK", p)
      let count = p.length >= 3 ? v.getUint16(1, true) : 0
      if (count > 0 && p.length < 3 + count * 8) throw short("SET_INK", p)
      return { type: "setInk", on: p[0] !== 0, area: Array.from({ length: count }, (_, i) => rect(3 + i * 8)) }
    }
    case FRAME.BYE:
      return { type: "bye" }
    case FRAME.PING:
      return { type: "ping" }
    default:
      return { type: "unknown", code: type }
  }
}

function frame(type: number, payloadLen: number): { bytes: Uint8Array; view: DataView; payload: number } {
  let bytes = new Uint8Array(5 + payloadLen)
  let view = new DataView(bytes.buffer)
  view.setUint32(0, payloadLen + 1, true)
  bytes[4] = type
  return { bytes, view, payload: 5 }
}

/**
 * Makes an IMAGE frame. `data` is 8-bit gray, one byte for each pixel: 0 is
 * black, 255 is white. Compress `data` first, as `encoding` tells. For zlib,
 * use the output of `CompressionStream("deflate")`.
 */
export function encodeImage(
  seq: number,
  rect: Rect,
  data: Uint8Array,
  encoding: Encoding = ENCODING.RAW,
  waveform: Waveform = WAVEFORM.AUTO,
): Uint8Array {
  let { bytes, view, payload: o } = frame(FRAME.IMAGE, 14 + data.length)
  view.setUint32(o, seq, true)
  view.setUint16(o + 4, rect.x, true)
  view.setUint16(o + 6, rect.y, true)
  view.setUint16(o + 8, rect.w, true)
  view.setUint16(o + 10, rect.h, true)
  bytes[o + 12] = encoding
  bytes[o + 13] = waveform
  bytes.set(data, o + 14)
  return bytes
}

/** Makes a CLEAR frame, which makes the screen white. */
export function encodeClear(waveform: Waveform = WAVEFORM.AUTO): Uint8Array {
  let f = frame(FRAME.CLEAR, 1)
  f.bytes[f.payload] = waveform
  return f.bytes
}

/**
 * Makes a SET_INK frame, which sets where the server draws the ink. If `on` is
 * `false`, the server draws no ink. If `on` is `true` and `area` is empty, it
 * draws on the full screen.
 *
 * With rectangles in `area`, the server draws only the strokes that start in a
 * rectangle, and only the parts that stay in the rectangles. A server with a
 * `proto` before 3 ignores the rectangles.
 */
export function encodeSetInk(on: boolean, area: Rect[] = []): Uint8Array {
  // Without rectangles, the frame of every protocol version.
  let f = frame(FRAME.SET_INK, area.length ? 3 + area.length * 8 : 1)
  f.bytes[f.payload] = on ? 1 : 0
  if (area.length) f.view.setUint16(f.payload + 1, area.length, true)
  area.forEach((r, i) => {
    let o = f.payload + 3 + i * 8
    f.view.setUint16(o, r.x, true)
    f.view.setUint16(o + 2, r.y, true)
    f.view.setUint16(o + 4, r.w, true)
    f.view.setUint16(o + 6, r.h, true)
  })
  return f.bytes
}

/** Makes a BYE frame, which tells the server to quit. */
export function encodeBye(): Uint8Array {
  return frame(FRAME.BYE, 0).bytes
}

/** Makes a PING frame, which tells the server that the link is up. */
export function encodePing(): Uint8Array {
  return frame(FRAME.PING, 0).bytes
}

/**
 * Converts premultiplied RGBA (8 bits for each channel) to 8-bit gray, on a
 * white background. It uses the Rec. 601 luma.
 *
 * For an app built with SolidRT, `sendPixels` from `remlink/solidrt` is faster.
 * It does this work on the GPU.
 */
export function rgbaToGray(rgba: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  let out = new Uint8Array(width * height)
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    let l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]
    out[j] = Math.min(255, Math.round(l + (255 - rgba[i + 3])))
  }
  return out
}

/**
 * Gets the bytes of `r` from a gray image that is `width` pixels wide. The
 * result is the data of an IMAGE for that rectangle.
 *
 * `r` must be fully in the image. Use `clip` from `remlink/rect` first. If `r`
 * has the full width, the result is a view into `gray`, not a copy.
 */
export function cropGray<B extends ArrayBufferLike>(gray: Uint8Array<B>, width: number, r: Rect): Uint8Array<B> | Uint8Array<ArrayBuffer> {
  if (r.x === 0 && r.w === width) return gray.subarray(r.y * width, (r.y + r.h) * width)
  let out = new Uint8Array(r.w * r.h)
  for (let row = 0; row < r.h; row++) {
    let from = (r.y + row) * width + r.x
    out.set(gray.subarray(from, from + r.w), row * r.w)
  }
  return out
}

/**
 * Turns a gray image a quarter turn counterclockwise. A `width` x `height`
 * image becomes `height` x `width`. Use it to turn a landscape page to the
 * tablet's portrait pixels.
 *
 * For an app built with SolidRT, `sendPixels` from `remlink/solidrt` is faster.
 * It does this work on the GPU.
 */
export function rotateGrayCounterClockwise(gray: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  let out = new Uint8Array(width * height)
  // out is `height` wide: out[row r, col c] = in[row c, col width - 1 - r].
  for (let r = 0, j = 0; r < width; r++) {
    let col = width - 1 - r
    for (let c = 0; c < height; c++, j++) out[j] = gray[c * width + col]
  }
  return out
}

// The server's side: the frames device/src/Wire.cpp writes, for tests and
// fakes (FrameDecoder reads them back).

/** Makes a HELLO frame, the first frame of a server. */
export function encodeHello(hello: Omit<Hello, "type">): Uint8Array {
  let firmware = textEncoder.encode(hello.firmware)
  let server = textEncoder.encode(hello.server)
  if (firmware.length > 255 || server.length > 255) throw new Error("remlink: HELLO strings are at most 255 bytes")
  let { bytes, view, payload: o } = frame(FRAME.HELLO, 9 + 1 + firmware.length + 1 + server.length)
  bytes.set(textEncoder.encode("RMKD"), o)
  bytes[o + 4] = hello.proto
  view.setUint16(o + 5, hello.width, true)
  view.setUint16(o + 7, hello.height, true)
  bytes[o + 9] = firmware.length
  bytes.set(firmware, o + 10)
  bytes[o + 10 + firmware.length] = server.length
  bytes.set(server, o + 11 + firmware.length)
  return bytes
}

/** Makes a PEN frame. It rounds positions to 1/16 pixel and pressure to 4096 steps. */
export function encodePen(samples: PenSample[]): Uint8Array {
  let { bytes, view, payload } = frame(FRAME.PEN, 2 + samples.length * PEN_SAMPLE_BYTES)
  view.setUint16(payload, samples.length, true)
  samples.forEach((s, i) => {
    let o = payload + 2 + i * PEN_SAMPLE_BYTES
    view.setUint32(o, s.t, true)
    view.setUint16(o + 4, Math.round(s.x * SUBPIXEL), true)
    view.setUint16(o + 6, Math.round(s.y * SUBPIXEL), true)
    view.setUint16(o + 8, Math.round(s.pressure * MAX_PRESSURE), true)
    view.setInt16(o + 10, s.tiltX, true)
    view.setInt16(o + 12, s.tiltY, true)
    bytes[o + 14] = s.distance
    bytes[o + 15] =
      (s.touching ? FLAG.TOUCHING : 0) | (s.eraser ? FLAG.ERASER : 0) | (s.inRange ? FLAG.IN_RANGE : 0) | (s.sideButton ? FLAG.SIDE_BUTTON : 0)
  })
  return bytes
}

/** Makes a TOUCH frame. It rounds positions to 1/16 pixel and pressure to 256 steps. */
export function encodeTouch(samples: TouchSample[]): Uint8Array {
  let { bytes, view, payload } = frame(FRAME.TOUCH, 2 + samples.length * TOUCH_SAMPLE_BYTES)
  view.setUint16(payload, samples.length, true)
  samples.forEach((s, i) => {
    let o = payload + 2 + i * TOUCH_SAMPLE_BYTES
    view.setUint32(o, s.t, true)
    view.setUint16(o + 4, Math.round(s.x * SUBPIXEL), true)
    view.setUint16(o + 6, Math.round(s.y * SUBPIXEL), true)
    bytes[o + 8] = Math.round(s.pressure * MAX_TOUCH_PRESSURE)
    bytes[o + 9] = s.size
    bytes[o + 10] = s.id
    bytes[o + 11] = s.touching ? FLAG.TOUCHING : 0
  })
  return bytes
}

/** Makes an ACK frame: the server has drawn the IMAGE with this `seq`. */
export function encodeAck(seq: number): Uint8Array {
  let f = frame(FRAME.ACK, 4)
  f.view.setUint32(f.payload, seq, true)
  return f.bytes
}

/** Makes a POWER frame: the user pressed the power button of the tablet. */
export function encodePower(): Uint8Array {
  return frame(FRAME.POWER, 0).bytes
}
