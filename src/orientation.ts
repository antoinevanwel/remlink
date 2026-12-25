/**
 * Converts between the tablet's portrait pixels and the pixels of the viewer.
 * In all functions, `width` and `height` are the portrait size of the tablet.
 * @module
 */

// The screen as the viewer holds the tablet, and the map between it and the
// tablet's own pixels. remlink speaks the tablet's portrait pixels (HELLO's
// width x height): IMAGE rects and data go out in them, pen and touch samples
// come back in them. A page shown turned works in the viewer's pixels and maps
// with these, the same convention as grayZlib's.
//
// "landscape": the tablet turned a quarter clockwise, its left edge on top.
// The tablet's top edge is then the viewer's right, and a viewer's pixel
// (vx, vy) is the tablet's (vy, height - 1 - vx).

import type { PenSample, Rect, TouchSample } from "./protocol.ts"

/** How the viewer holds the tablet. */
export type Orientation = "portrait" | "landscape"

/** Returns the size of the screen for the viewer. */
export function viewerSize(o: Orientation, width: number, height: number): { width: number; height: number } {
  return o === "landscape" ? { width: height, height: width } : { width, height }
}

/**
 * Converts a position from the tablet's pixels to the viewer's pixels.
 *
 * A position is a point, not the index of a pixel. (0, 0) is a corner of the
 * screen, not the center of a pixel. Thus the center of a pixel becomes the
 * center of the new pixel.
 */
export function toViewer(o: Orientation, x: number, y: number, width: number, height: number): [number, number] {
  return o === "landscape" ? [height - y, x] : [x, y]
}

/**
 * Converts a position from the viewer's pixels to the tablet's pixels. It is
 * the opposite of {@link toViewer}.
 */
export function toTablet(o: Orientation, x: number, y: number, width: number, height: number): [number, number] {
  return o === "landscape" ? [y, height - x] : [x, y]
}

/** Converts a rectangle from the tablet's pixels to the viewer's pixels. */
export function rectToViewer(o: Orientation, r: Rect, width: number, height: number): Rect {
  return o === "landscape" ? { x: height - (r.y + r.h), y: r.x, w: r.h, h: r.w } : { ...r }
}

/**
 * Converts a rectangle from the viewer's pixels to the tablet's pixels, for
 * example for `sendImage` or `setInk`.
 */
export function rectToTablet(o: Orientation, r: Rect, width: number, height: number): Rect {
  return o === "landscape" ? { x: r.y, y: height - (r.x + r.w), w: r.h, h: r.w } : { ...r }
}

/**
 * Converts a pen sample from the tablet's pixels to the viewer's pixels. It
 * turns the tilt with the position. The other fields do not change.
 */
export function penToViewer(o: Orientation, s: PenSample, width: number, height: number): PenSample {
  if (o === "portrait") return { ...s }
  let [x, y] = toViewer(o, s.x, s.y, width, height)
  // A step (dx, dy) on the tablet is (-dy, dx) to the viewer. `|| 0` keeps -0 out.
  return { ...s, x, y, tiltX: -s.tiltY || 0, tiltY: s.tiltX }
}

/**
 * Converts a touch sample from the tablet's pixels to the viewer's pixels. The
 * other fields do not change.
 */
export function touchToViewer(o: Orientation, s: TouchSample, width: number, height: number): TouchSample {
  let [x, y] = toViewer(o, s.x, s.y, width, height)
  return { ...s, x, y }
}
