// Page pixels -> the IMAGE payload: premultiplied RGBA8 -> 8-bit gray ->
// zlib (RFC 1950), or gray already at hand -> zlib (deflate). A full page is
// 2.6 million pixels, a few hundred ms of JS, so a program with a UI may want
// to run it in a worker.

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

/** zlib (RFC 1950) of `data`, e.g. gray bytes already at hand: the IMAGE payload for ENCODING.ZLIB. */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  // A Blob takes no view of shared memory: copy such a one.
  let bytes = data.buffer instanceof ArrayBuffer ? (data as Uint8Array<ArrayBuffer>) : data.slice()
  let zlib = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))
  return new Uint8Array(await new Response(zlib).arrayBuffer())
}
