/**
 * Makes image data: gray, compressed with zlib.
 * @module
 */

// Page pixels -> the IMAGE payload: premultiplied RGBA8 -> 8-bit gray ->
// zlib (RFC 1950), or gray already at hand -> zlib (deflate). A full page is
// 2.6 million pixels: 10 to 20 ms with a JIT compiler (Bun, Node), but more
// than 0.5 s without one (SolidRT), where the GPU does it (solidrt/gray.ts).

import { rgbaToGray, rotateGrayCounterClockwise } from "./protocol.ts"
import type { Orientation } from "./orientation.ts"

/**
 * Converts premultiplied RGBA (8 bits for each channel) to image data: 8-bit
 * gray, compressed with zlib (RFC 1950).
 *
 * For `"landscape"`, give the pixels as the viewer sees them. The function
 * turns them to the tablet's portrait pixels. The image is then `height` x
 * `width`. For `orientation`, `true` is the same as `"landscape"`, and `false`
 * is the same as `"portrait"`.
 *
 * For an app built with SolidRT, `remlink/solidrt` has faster alternatives that
 * use the GPU: `createTabletMirror`, and `grayShader` with `sendGrayTexture`.
 */
export async function grayZlib(rgba: Uint8Array, width: number, height: number, orientation: Orientation | boolean = "portrait"): Promise<Uint8Array> {
  let gray = rgbaToGray(rgba, width, height)
  let landscape = orientation === true || orientation === "landscape"
  return deflate(landscape ? rotateGrayCounterClockwise(gray, width, height) : gray)
}

/**
 * Compresses `data` with zlib (RFC 1950). Use it for gray bytes that you
 * already have. Send the result with `ENCODING.ZLIB`.
 */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  // A Blob takes no view of shared memory: copy such a one.
  let bytes = data.buffer instanceof ArrayBuffer ? (data as Uint8Array<ArrayBuffer>) : data.slice()
  let zlib = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))
  return new Uint8Array(await new Response(zlib).arrayBuffer())
}
