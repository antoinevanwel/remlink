// Page pixels -> the IMAGE payload: premultiplied RGBA8 -> 8-bit gray ->
// zlib (RFC 1950). A full page is 2.6 million pixels, a few hundred ms of
// JS, so a program with a UI may want to run it in a worker.

import { rgbaToGray, rotateGrayCounterClockwise } from "./protocol.ts"

/**
 * Premultiplied RGBA8 -> 8-bit gray -> zlib (RFC 1950), the IMAGE payload.
 * `landscape`: the pixels are the landscape view (the page turned a quarter
 * clockwise), so turn them back into the tablet's portrait pixels first; the
 * payload is then height x width.
 */
export async function grayZlib(rgba: Uint8Array, width: number, height: number, landscape = false): Promise<Uint8Array> {
  let gray = rgbaToGray(rgba, width, height)
  return deflate(landscape ? rotateGrayCounterClockwise(gray, width, height) : gray)
}

async function deflate(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  let cs = new CompressionStream("deflate")
  let writer = cs.writable.getWriter()
  let written = writer.write(data).then(() => writer.close())
  let parts: Uint8Array[] = []
  let total = 0
  let reader = cs.readable.getReader()
  for (;;) {
    let { value, done } = await reader.read()
    if (done || !value) break
    parts.push(value)
    total += value.length
  }
  await written
  let out = new Uint8Array(total)
  let off = 0
  for (let p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}
