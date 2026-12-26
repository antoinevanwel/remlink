// An image or a video frame, sent to a rect of the tablet's screen: scaled to
// it, made gray and turned on the GPU, without the app writing a shader or
// owning a render target. An app that wants a look of its own (a dither, a
// sketch) writes grayAt and uses gray.ts.
//
// Both are plain functions, for event handlers and callbacks: the pass is
// compiled once, at the first send, and each call frees its own textures.

import { compileFragmentProgram, createRenderPipeline, createShaderTarget, createTexture, destroyTexture, glsl, type TextureId } from "@solidrt/core/gpu"
import { untrack } from "solid-js"
import type { Link } from "../link.ts"
import { rectToTablet, viewerSize, type Orientation } from "../orientation.ts"
import type { Pixels } from "../pixels.ts"
import { ENCODING, WAVEFORM, type Rect, type Waveform } from "../protocol.ts"
import { clip } from "../rect.ts"
import { grayParams, grayShader, graySize, readGrayZlib } from "./gray.ts"

/** The options of {@link sendPixels} and {@link sendTexture}. */
export type SendOptions = {
  /** How the viewer holds the tablet. The default is `"portrait"`. */
  orientation?: Orientation
  /**
   * How the tablet refreshes the area. The default is `WAVEFORM.AUTO`, in
   * grays. For video, use `WAVEFORM.ANIMATION`, which is fast but shows only
   * black and white.
   */
  waveform?: Waveform
}

// uRect is where the whole content goes, in the viewer's pixels (x, y, w, h).
const CONTENT_GRAY = glsl`
uniform sampler2D uContent;
uniform vec4 uRect;

float grayAt(ivec2 p) {
  return grayOf(texture(uContent, (viewerAt(p) - uRect.xy) / uRect.zw));
}
`

let pipeline: ReturnType<typeof createRenderPipeline> | undefined

/**
 * Sends an image in memory to `rect` on the tablet's screen, for example a
 * decoded picture. The function scales the image to `rect` and converts it to
 * gray on the GPU. Transparent pixels become white.
 *
 * `pixels` is premultiplied RGBA, 8 bits for each channel. `rect` is in the
 * viewer's pixels. The function does not send the part of `rect` that is
 * outside the screen.
 *
 * Resolves to `true` when the tablet has drawn the image, or when no part of
 * `rect` is on the screen. Resolves to `false` when there is no link or when
 * the link drops. In that case, send the image again later. You can call it
 * from event handlers and callbacks.
 */
export async function sendPixels(link: Pick<Link, "status" | "sendImage">, pixels: Pixels, rect: Rect, options: SendOptions = {}): Promise<boolean> {
  if (!hello(link)) return false
  // Without a mip chain, an image made smaller loses lines between the samples.
  let mipmap = pixels.width > rect.w || pixels.height > rect.h
  let texture = createTexture(pixels.data, pixels.width, pixels.height, { mipmap, autoFree: false, label: "tablet-pixels" })
  try {
    return await sendTexture(link, texture, rect, options)
  } finally {
    destroyTexture(texture)
  }
}

/**
 * Sends a texture to `rect` on the tablet's screen, for example a video frame.
 * It sends the texture as it is at the call. For the other rules, see
 * {@link sendPixels}.
 *
 * For video, wait for the result before you send the next frame. If the
 * texture is larger than `rect`, create it with `mipmap: true` for a smoother
 * image.
 */
export async function sendTexture(link: Pick<Link, "status" | "sendImage">, texture: TextureId, rect: Rect, options: SendOptions = {}): Promise<boolean> {
  let screen = hello(link)
  if (!screen) return false
  let { width, height } = screen
  let orientation = options.orientation ?? "portrait"
  let viewer = viewerSize(orientation, width, height)
  let visible = clip(rect, viewer.width, viewer.height)
  if (!visible) return true
  let area = rectToTablet(orientation, visible, width, height)
  let size = graySize(area)
  pipeline ??= createRenderPipeline(compileFragmentProgram(grayShader(CONTENT_GRAY), { label: "tablet-send" }), { label: "tablet-send" })
  let target = createShaderTarget(
    pipeline,
    size.width,
    size.height,
    { ...grayParams(area, { orientation, height }), uRect: [rect.x, rect.y, rect.w, rect.h] },
    { textures: { uContent: texture }, filter: "nearest", autoFree: false, label: "tablet-send" },
  )
  let zlib: Uint8Array
  try {
    zlib = await readGrayZlib(target, area)
  } finally {
    destroyTexture(target)
  }
  return link.sendImage(area, zlib, ENCODING.ZLIB, options.waveform ?? WAVEFORM.AUTO)
}

/** What the connected server said of its screen; null without a link. */
function hello(link: Pick<Link, "status">) {
  let status = untrack(() => link.status())
  return status.state === "connected" ? status.hello : null
}
