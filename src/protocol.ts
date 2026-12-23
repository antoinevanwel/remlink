// The remlink wire protocol, PC side (docs/protocol.md is the spec; keep
// device/src/protocol.h in step). Uses Uint8Array, DataView and TextDecoder.

/**
 * What HELLO's `proto` says of an agent built from these sources: 2 added
 * TOUCH, 3 the rectangles of SET_INK.
 */
export const PROTOCOL_VERSION = 3

export const FRAME = {
  HELLO: 0x01,
  PEN: 0x02,
  ACK: 0x03,
  TOUCH: 0x04,
  IMAGE: 0x81,
  CLEAR: 0x82,
  SET_INK: 0x83,
  BYE: 0x84,
  PING: 0x85,
} as const

export const MAX_FRAME = 16 << 20
export const SUBPIXEL = 16
export const MAX_PRESSURE = 4095
export const MAX_TOUCH_PRESSURE = 255

/** The flags byte of a PEN sample; a TOUCH sample has TOUCHING alone. */
const FLAG = { TOUCHING: 1, ERASER: 2, IN_RANGE: 4, SIDE_BUTTON: 8 } as const
const PEN_SAMPLE_BYTES = 16
const TOUCH_SAMPLE_BYTES = 12

export const ENCODING = { RAW: 0, ZLIB: 1 } as const
export type Encoding = (typeof ENCODING)[keyof typeof ENCODING]

/**
 * How an IMAGE's rect (or a CLEAR's screen) is refreshed. AUTO: the default
 * grays refresh. The others put the rect in that fast black/white screen
 * mode while images keep coming (video, animation), and back to grays about
 * a second after the last one, which clears the ghosting they leave.
 */
export const WAVEFORM = { AUTO: 0, ANIMATION: 1, MONO: 2, PEN: 3 } as const
export type Waveform = (typeof WAVEFORM)[keyof typeof WAVEFORM]

/** A rectangle of the screen, in screen pixels. */
export type Rect = { x: number; y: number; w: number; h: number }

export type Hello = {
  type: "hello"
  proto: number
  width: number
  height: number
  firmware: string
  agent: string
}

/** One pen report. x/y in screen pixels (fractional), pressure 0..1. */
export type PenSample = {
  t: number
  x: number
  y: number
  pressure: number
  tiltX: number
  tiltY: number
  distance: number
  touching: boolean
  eraser: boolean
  inRange: boolean
  sideButton: boolean
  /**
   * Set on the sample the link adds when it drops with the pen on or over
   * the screen: the stroke ended, but the pen did not lift (so it is not a
   * tap). Never set by the agent.
   */
  cancelled?: true
}

/**
 * One report of one contact on the touchscreen, a finger or a resting palm.
 * A contact is a run of samples with the same `id` and `touching` set, ended
 * by one with `touching` cleared.
 */
export type TouchSample = {
  /** ms since the agent started: the clock of PenSample.t. */
  t: number
  /** Tells contacts that are down together apart; free for a new contact once its own has lifted. */
  id: number
  /** Screen pixels (fractional); in the last sample, where the finger lifted. */
  x: number
  y: number
  /** 0..1; 0 in the last sample. */
  pressure: number
  /** The contact's longer axis, 0..255 in the touchscreen's own units; 0 in the last sample. */
  size: number
  touching: boolean
  /**
   * Set on a last sample that is not a lift: the contact ended some other
   * way (the link dropped; out of a PalmFilter, it proved to be the hand),
   * so it is not a tap. Never set by the agent.
   */
  cancelled?: true
}

export type DeviceFrame =
  | Hello
  | { type: "pen"; samples: PenSample[] }
  | { type: "touch"; samples: TouchSample[] }
  | { type: "ack"; seq: number }
  | { type: "unknown"; code: number }

const textDecoder = new TextDecoder()

/** Accumulates stdout chunks from the agent and yields complete frames. */
export class FrameDecoder {
  private buf = new Uint8Array(64 * 1024)
  private len = 0

  push(chunk: Uint8Array): DeviceFrame[] {
    this.append(chunk)
    let frames: DeviceFrame[] = []
    let off = 0
    let view = new DataView(this.buf.buffer, this.buf.byteOffset, this.len)
    while (this.len - off >= 5) {
      let n = view.getUint32(off, true)
      if (n === 0 || n > MAX_FRAME) throw new Error(`remlink: bad frame length ${n}`)
      if (this.len - off - 4 < n) break
      frames.push(parseFrame(this.buf[off + 4], this.buf.subarray(off + 5, off + 4 + n)))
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

/** The sample count of a PEN or TOUCH payload, having checked that it holds them all. */
function sampleCount(name: string, p: Uint8Array, v: DataView, sampleBytes: number): number {
  let count = p.length >= 2 ? v.getUint16(0, true) : 0
  if (p.length < 2 + count * sampleBytes) throw new Error(`remlink: short ${name} frame (${p.length} bytes)`)
  return count
}

function parseFrame(type: number, p: Uint8Array): DeviceFrame {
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
      let agent = string()
      return { type: "hello", proto: p[4], width: v.getUint16(5, true), height: v.getUint16(7, true), firmware, agent }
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
 * An IMAGE frame: `data` is w*h bytes of 8-bit gray (0 black, 255 white),
 * already encoded as `encoding` says (zlib: the output of
 * CompressionStream("deflate")).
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

export function encodeClear(waveform: Waveform = WAVEFORM.AUTO): Uint8Array {
  let f = frame(FRAME.CLEAR, 1)
  f.bytes[f.payload] = waveform
  return f.bytes
}

/**
 * Where the agent draws the pen's ink itself: nowhere (`on` false), the
 * whole screen, or with `area` only strokes that start in one of its
 * rectangles, as far as they stay in them. An agent before proto 3 ignores
 * the rectangles.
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

export function encodeBye(): Uint8Array {
  return frame(FRAME.BYE, 0).bytes
}

export function encodePing(): Uint8Array {
  return frame(FRAME.PING, 0).bytes
}

/**
 * Premultiplied RGBA8 (the usual layout of a GPU readback) to 8-bit gray:
 * Rec. 601 luma, composited over white.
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
 * Rotates a one-byte-per-pixel image a quarter turn counterclockwise: a
 * width x height image becomes height x width. It undoes the landscape
 * view's clockwise turn, bringing a captured landscape page back into the
 * tablet's portrait pixels.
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
