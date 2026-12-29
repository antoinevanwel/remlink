/**
 * Finds the taps on the buttons of a page.
 * @module
 */

// The tablet's input routed to a page's targets (its buttons): pen samples
// split into ink and taps, finger touches into taps. The step between
// PalmFilter (remlink/touch) and StrokeBuilder (remlink/strokes) for a page
// with buttons.
//
// What a stroke is is settled at pen-down, as the server settles whether it
// is ink (Link.setInk): a pen tip on a target is a tap, fired at lift if
// the pen is still on that target; anything else is ink. The eraser on a
// target is ignored, and so is a stroke that starts outside the ink area, if
// the router has one. Ink samples, including the lift that ends a stroke and
// hover, pass through unchanged for the StrokeBuilder. A finger taps the
// same way, at lift, and never inks. A stroke or a contact that ends
// `cancelled` (the link dropped, or the contact proved to be the palm) did
// not lift, so it is never a tap. Keeping the targets out of the ink area
// (setInk(inkAreaWithout(targets, ...))) stops the server inking them.

import type { PenSample, TouchSample } from "./protocol.ts"
import { clip, grow, inRect, subtract, type Rect } from "./rect.ts"

/** A button: a rectangle with an id. */
export type Target<Id extends string> = { id: Id; rect: Rect }

/** Returns the `id` of the first target at a point, or `null`. */
export function hitTarget<Id extends string>(targets: Target<Id>[], x: number, y: number): Id | null {
  return targets.find(t => inRect(t.rect, x, y))?.id ?? null
}

/**
 * Returns the screen without the targets, as rectangles for `setInk`. The
 * server then draws no ink on the targets. If there are no targets, the result
 * is the full screen. If the targets cover the full screen, the result is an
 * empty list, which means no ink.
 *
 * The function first makes each target larger by `margin` and rounds it
 * outward to whole pixels. The margin is necessary because the server rounds
 * the pen position to a whole pixel, and `PenRouter` does not. With a margin
 * of 1, a tap on a target never leaves ink. A stroke that starts in the margin
 * is ink for the router, but the server does not draw it.
 *
 * If you give `inkArea`, the result contains only that part of the screen. Give
 * the same area to `PenRouter`. The margin then also applies to the edges of
 * the ink area, but not to the edges of the screen.
 */
export function inkAreaWithout(targets: Target<string>[], width: number, height: number, margin = 1, inkArea?: Rect[]): Rect[] {
  let screen = { x: 0, y: 0, w: width, h: height }
  let noInk = targets.map(t => t.rect)
  if (inkArea) noInk.push(...subtract(screen, inkArea))
  return subtract(screen, noInk.flatMap(r => clip(grow(r, margin), width, height) ?? []))
}

type State<Id> = { kind: "ink" } | { kind: "ignore" } | { kind: "tap"; id: Id; x: number; y: number }

/** The result of {@link PenRouter.push}. */
export type Routed<Id> = {
  /** The ink and hover samples. Give them to `StrokeBuilder`. */
  ink: PenSample[]
  /** The targets with a tap, in order. */
  taps: Id[]
  /**
   * The number of strokes that started on a target but were not taps. The pen
   * lifted at a different position, or the stroke was cancelled. If the server
   * draws ink on that target, paint over the mark.
   */
  cancelled: number
}

/**
 * Divides the pen samples into ink and taps. It calls `targets` at each
 * pen-down and each lift, so the targets can change.
 *
 * If you give `inkArea`, a stroke that starts outside its rectangles and not
 * on a target is not ink. The router calls it at each pen-down. The default is
 * the full screen.
 */
export class PenRouter<Id extends string> {
  private state: State<Id> | null = null

  private targets: () => Target<Id>[]
  private inkArea: (() => Rect[]) | undefined

  constructor(targets: () => Target<Id>[], inkArea?: () => Rect[]) {
    this.targets = targets
    this.inkArea = inkArea
  }

  /** Whether a stroke that starts at the point, on no target, is ink. */
  private inks(x: number, y: number): boolean {
    return !this.inkArea || this.inkArea().some(r => inRect(r, x, y))
  }

  /** Takes the next pen samples. Returns the ink and the taps. */
  push(samples: PenSample[]): Routed<Id> {
    let out: Routed<Id> = { ink: [], taps: [], cancelled: 0 }
    for (let s of samples) {
      if (s.touching && !this.state) {
        let id = hitTarget(this.targets(), s.x, s.y)
        if (id === null) this.state = { kind: this.inks(s.x, s.y) ? "ink" : "ignore" }
        else this.state = s.eraser ? { kind: "ignore" } : { kind: "tap", id, x: s.x, y: s.y }
      }
      let st = this.state
      if (s.touching) {
        if (st?.kind === "ink") out.ink.push(s)
        else if (st?.kind === "tap") {
          st.x = s.x
          st.y = s.y
        }
        continue
      }
      // Lifted or hovering.
      if (st?.kind === "tap") {
        if (!s.cancelled && hitTarget(this.targets(), st.x, st.y) === st.id) out.taps.push(st.id)
        else out.cancelled++
      }
      this.state = null
      out.ink.push(s)
    }
    return out
  }

  /** Forgets the current input. */
  reset() {
    this.state = null
  }
}

/**
 * Finds the taps of fingers on the targets. A tap must start and end on the
 * same target. Fingers never make ink.
 *
 * The router reports a tap at the lift, not at the start. The reason is that
 * the hand can touch the screen before the pen is near it. `PalmFilter`
 * cancels that contact only when the pen comes. A cancelled contact is not a
 * tap.
 *
 * Give it only the samples that `PalmFilter` returns, from its `pen` method
 * and from its `touch` method. It calls `targets` at the start and at the lift
 * of each contact, so the targets can change.
 */
export class TouchRouter<Id extends string> {
  /** The contacts down, by id: the target each went down on, or null. */
  private contacts = new Map<number, Id | null>()

  private targets: () => Target<Id>[]

  constructor(targets: () => Target<Id>[]) {
    this.targets = targets
  }

  /** Takes the next touch samples. Returns the targets with a tap, in order. */
  push(samples: TouchSample[]): Id[] {
    let taps: Id[] = []
    for (let s of samples) {
      if (s.touching) {
        if (!this.contacts.has(s.id)) this.contacts.set(s.id, hitTarget(this.targets(), s.x, s.y))
        continue
      }
      let id = this.contacts.get(s.id)
      this.contacts.delete(s.id)
      if (id != null && !s.cancelled && hitTarget(this.targets(), s.x, s.y) === id) taps.push(id)
    }
    return taps
  }

  /** Forgets the current input. */
  reset() {
    this.contacts.clear()
  }
}
