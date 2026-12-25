// The tablet's gray made on the GPU. An IMAGE is one byte of gray a pixel;
// a texture is four bytes a texel. So a pass that writes four neighboring
// gray pixels into each texel's r, g, b and a makes a texture whose
// readback is the IMAGE's bytes as they are, and JS never touches a pixel.
//
// The app writes what the gray is, `float grayAt(ivec2 p)` (0 black, 1
// white) at a pixel of the tablet's screen, and grayShader wraps it in the
// pass: its main() packs, adding the rect's origin (grayParams), so a pass
// covers one rect and renders nothing else. The same source wrapped "plain"
// is that rect in plain gray, one pixel a texel, for a preview on the
// desktop of what the tablet shows.

import { readTextureAsync, type TextureId } from "@solidrt/core/gpu"
import { deflate } from "../gray-zlib.ts"
import type { Link } from "../link.ts"
import { cropGray, ENCODING, WAVEFORM, type Rect, type Waveform } from "../protocol.ts"

/**
 * How a texture holds the gray pixels.
 *
 * `"packed"` has four gray pixels in each texel, for {@link sendGrayTexture}.
 * `"plain"` has one gray pixel in each texel, for display.
 */
export type GrayLayout = "packed" | "plain"

/**
 * Makes a fragment shader for `createShaderTexture`. The texture then holds a
 * rectangle of the tablet's screen, in gray.
 *
 * `source` must contain your uniforms and the function `float grayAt(ivec2
 * p)`. The function returns the gray at pixel `p` of the tablet's screen, in
 * the tablet's own pixels. Do not write a `main()` or a `#version` line in
 * `source`.
 *
 * The shader declares `uniform vec2 uGrayOrigin` before `source`. It is the
 * top left corner of the rectangle, and `grayAt` can use it. For example, `p -
 * ivec2(uGrayOrigin)` is the pixel in the rectangle.
 *
 * Set the size of the texture with `graySize(rect, layout)`, and its params
 * with `grayParams(rect)`. When the rectangle changes, set the two again with
 * `setTargetSize` and `setTargetParams`.
 *
 * For a packed texture, a width that is a multiple of 4 is faster. With a
 * different width, each row ends with unused pixels, and `sendGrayTexture`
 * must copy all rows to remove them.
 */
export function grayShader(source: string, layout: GrayLayout = "packed"): string {
  let main =
    layout === "packed"
      ? `void main() {
  ivec2 t = ivec2(floor(vUV * iResolution.xy));
  ivec2 p = ivec2(uGrayOrigin) + ivec2(t.x * 4, t.y);
  fragColor = vec4(grayAt(p), grayAt(p + ivec2(1, 0)), grayAt(p + ivec2(2, 0)), grayAt(p + ivec2(3, 0)));
}
`
      : `void main() {
  float g = grayAt(ivec2(uGrayOrigin) + ivec2(floor(vUV * iResolution.xy)));
  fragColor = vec4(g, g, g, 1.0);
}
`
  // The declaration on one line of its own, so a compile error in `source`
  // cites its line one further on, and nothing else moves.
  return `uniform vec2 uGrayOrigin;\n${source}\n${main}`
}

/**
 * Returns the size of the texture for `rect`. A packed texture is `ceil(w /
 * 4)` x `h` texels. A plain texture is `w` x `h` texels.
 */
export function graySize(rect: Rect, layout: GrayLayout = "packed"): { width: number; height: number } {
  return { width: layout === "packed" ? Math.ceil(rect.w / 4) : rect.w, height: rect.h }
}

/**
 * Returns the params that the shader of {@link grayShader} needs for `rect`:
 * its top left corner on the tablet's screen.
 */
export function grayParams(rect: Rect): { uGrayOrigin: [number, number] } {
  return { uGrayOrigin: [rect.x, rect.y] }
}

/**
 * Sends a packed gray texture to `rect` on the tablet's screen. The texture
 * must contain only the pixels of `rect`. The function reads the texture
 * without a wait in the frame, compresses the data and sends it with
 * `waveform`.
 *
 * Resolves to `true` when the tablet has drawn the image. Resolves to `false`
 * when there is no link or when the link drops. In that case, send the area
 * again later. Rejects when the size of the texture is not `graySize(rect)`,
 * or when the texture cannot be read.
 */
export async function sendGrayTexture(link: Pick<Link, "sendImage">, texture: TextureId, rect: Rect, waveform: Waveform = WAVEFORM.AUTO): Promise<boolean> {
  return link.sendImage(rect, await readGrayZlib(texture, rect), ENCODING.ZLIB, waveform)
}

/**
 * sendGrayTexture up to the send: the packed texture of `rect` read back,
 * its padding dropped, deflated. For the bridge's own use, which checks
 * that the image still holds before it sends it.
 */
export async function readGrayZlib(texture: TextureId, rect: Rect): Promise<Uint8Array> {
  let { width, height, data } = await readTextureAsync(texture)
  let want = graySize(rect)
  if (width !== want.width || height !== want.height) {
    throw new Error(`remlink: a gray texture for a ${rect.w}x${rect.h} rect is ${want.width}x${want.height} texels, not ${width}x${height}`)
  }
  let gray = width * 4 === rect.w ? data : cropGray(data, width * 4, { x: 0, y: 0, w: rect.w, h: rect.h })
  return deflate(gray)
}
