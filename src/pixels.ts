/**
 * Fits a page to the size of the screen.
 * @module
 */

// Page pixels: a page rendered or captured on the PC (e.g. at a display
// scale) can be off by a pixel from the tablet's 1404 x 1872. Normalize to
// exactly that size before encoding it.

/** An image in premultiplied RGBA, 8 bits for each channel. */
export type Pixels = { width: number; height: number; data: Uint8Array }

/**
 * Gives a premultiplied RGBA image the size `width` x `height`. It crops the
 * image, or adds opaque white.
 */
export function fitPixels(img: Pixels, width: number, height: number): Pixels {
  if (img.width === width && img.height === height) return img
  let out = new Uint8Array(width * height * 4).fill(255)
  let w = Math.min(width, img.width)
  let h = Math.min(height, img.height)
  for (let y = 0; y < h; y++) {
    out.set(img.data.subarray(y * img.width * 4, y * img.width * 4 + w * 4), y * width * 4)
  }
  return { width, height, data: out }
}
