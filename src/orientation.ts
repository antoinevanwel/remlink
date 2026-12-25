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

/** The screen as the viewer holds it, from the tablet's own size (HELLO's width x height). */
export function viewerSize(o: Orientation, width: number, height: number): { width: number; height: number } {
  return o === "landscape" ? { width: height, height: width } : { width, height }
}

/**
 * A position in tablet pixels -> the viewer's. Positions are continuous, as
 * samples are: (0, 0) is a corner of the screen, not the middle of a pixel,
 * so a pixel's center maps to the center of the pixel it lands on.
 * `width` x `height` is the tablet's own size.
 */
export function toViewer(o: Orientation, x: number, y: number, width: number, height: number): [number, number] {
  return o === "landscape" ? [height - y, x] : [x, y]
}

/** A position in the viewer's pixels -> the tablet's; undoes toViewer. */
export function toTablet(o: Orientation, x: number, y: number, width: number, height: number): [number, number] {
  return o === "landscape" ? [y, height - x] : [x, y]
}

/** A rect in tablet pixels -> the rect it covers in the viewer's. */
export function rectToViewer(o: Orientation, r: Rect, width: number, height: number): Rect {
  return o === "landscape" ? { x: height - (r.y + r.h), y: r.x, w: r.h, h: r.w } : { ...r }
}

/** A rect in the viewer's pixels -> the rect it covers in the tablet's, e.g. for an IMAGE or setInk. */
export function rectToTablet(o: Orientation, r: Rect, width: number, height: number): Rect {
  return o === "landscape" ? { x: r.y, y: height - (r.x + r.w), w: r.h, h: r.w } : { ...r }
}

/**
 * A pen sample in the viewer's space: x and y mapped, and the tilt turned
 * with them, (tiltX, tiltY) given the same quarter turn as a step of the
 * pen, so it bears on the viewer's axes as it did on the tablet's. Every
 * other field is kept.
 */
export function penToViewer(o: Orientation, s: PenSample, width: number, height: number): PenSample {
  if (o === "portrait") return { ...s }
  let [x, y] = toViewer(o, s.x, s.y, width, height)
  // A step (dx, dy) on the tablet is (-dy, dx) to the viewer. `|| 0` keeps -0 out.
  return { ...s, x, y, tiltX: -s.tiltY || 0, tiltY: s.tiltX }
}

/** A touch sample in the viewer's space: x and y mapped, every other field kept. */
export function touchToViewer(o: Orientation, s: TouchSample, width: number, height: number): TouchSample {
  let [x, y] = toViewer(o, s.x, s.y, width, height)
  return { ...s, x, y }
}
