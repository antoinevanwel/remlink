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
 * "packed": four gray pixels a texel, for sendGrayTexture. "plain": a
 * pixel a texel, the gray in r, g and b, opaque, for display.
 */
export type GrayLayout = "packed" | "plain"

/**
 * A fragment source for a shader texture (createShaderTexture) that holds
 * a rect of the tablet's screen in gray: `source` with a main() around it.
 * `source` declares its own uniforms and `float grayAt(ivec2 p)`, the gray
 * at pixel `p` of the tablet's screen (its own pixels, HELLO's width x
 * height); it has no main() and no #version line (the runtime adds the
 * header). The wrapper declares `uniform vec2 uGrayOrigin`, the rect's
 * top-left corner, ahead of it, so grayAt may read it too (`p -
 * ivec2(uGrayOrigin)` is the pixel within the rect). Size the texture with
 * graySize(rect, layout) and set grayParams(rect) on it, at creation and
 * whenever the rect changes (setTargetSize, setTargetParams).
 *
 * Packed, a rect whose width is not a multiple of 4 ends each row in a
 * texel with pixels past the rect; sendGrayTexture drops them, but it must
 * copy every row to do so, which a width that is a multiple of 4 saves.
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

/** The size of the texture that holds `rect` in `layout`: ceil(w / 4) x h texels packed, w x h plain. */
export function graySize(rect: Rect, layout: GrayLayout = "packed"): { width: number; height: number } {
  return { width: layout === "packed" ? Math.ceil(rect.w / 4) : rect.w, height: rect.h }
}

/** The params grayShader's main() takes for `rect`: its origin on the tablet's screen. */
export function grayParams(rect: Rect): { uGrayOrigin: [number, number] } {
  return { uGrayOrigin: [rect.x, rect.y] }
}

/**
 * Sends a packed gray texture to `rect` of the tablet's screen: reads it
 * back (readTextureAsync, so the frame does not wait on the GPU), drops a
 * row's padding if there is any, deflates it and sends it with
 * `waveform`. The texture holds the rect's pixels and nothing else, the
 * whole of it read and sent. Resolves as Link.sendImage does: true once
 * the tablet has drawn it, false if it will not be (no link, or it
 * dropped), so keep the rect dirty on false. Rejects when the texture's
 * size is not graySize(rect), or the readback fails.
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
