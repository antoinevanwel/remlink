// The tablet's input routed to a page's targets (its buttons): pen samples
// split into ink and taps, finger touches into presses. The step between
// PalmFilter (remlink/touch) and StrokeBuilder (remlink/strokes) for a page
// with buttons.
//
// What a stroke is is settled at pen-down, as the server settles whether it
// is ink (Link.setInk): a pen tip on a target is a tap, fired at lift if
// the pen is still on that target; anything else is ink. The eraser on a
// target is ignored. Ink samples, including the lift that ends a stroke and
// hover, pass through unchanged for the StrokeBuilder. A stroke or a contact
// that ends `cancelled` (the link dropped, or the contact proved to be the
// palm) did not lift, so it is never a tap. Keeping the targets out of the
// ink area (setInk(inkAreaWithout(targets, ...))) stops the server inking them.

import type { PenSample, TouchSample } from "./protocol.ts"
import { clip, grow, inRect, subtract, type Rect } from "./rect.ts"

export type Target<Id extends string> = { id: Id; rect: Rect }

/** The first target under a point, or null. */
export function hitTarget<Id extends string>(targets: Target<Id>[], x: number, y: number): Id | null {
  return targets.find(t => inRect(t.rect, x, y))?.id ?? null
}

/**
 * The ink area of a width x height screen with these targets on it: the
 * screen without them, for Link.setInk. Each target is grown by `margin`
 * and snapped out to whole pixels first. The server tests a pen-down at its
 * position rounded to the nearest pixel, PenRouter at the exact one: the
 * default margin of 1 keeps every pen-down that taps a target out of the
 * ink area. (One in the margin is ink to the router that the server does not
 * draw, which the page's own painting of its strokes shows.) No targets:
 * the whole screen; targets covering it all: [], no ink.
 */
export function inkAreaWithout(targets: Target<string>[], width: number, height: number, margin = 1): Rect[] {
  let holes = targets.flatMap(t => clip(grow(t.rect, margin), width, height) ?? [])
  return subtract({ x: 0, y: 0, w: width, h: height }, holes)
}

type State<Id> = { kind: "ink" } | { kind: "ignore" } | { kind: "tap"; id: Id; x: number; y: number }

export type Routed<Id> = {
  /** The samples that are ink or hover, for a StrokeBuilder. */
  ink: PenSample[]
  /** The targets tapped, in order. */
  taps: Id[]
  /**
   * Pen-downs on a target that did not tap: lifted elsewhere, or cancelled.
   * Where the server inks the target, it has drawn a mark there that the
   * page should paint over.
   */
  cancelled: number
}

/** Pen samples in, ink and taps out. `targets` is read at every pen-down and lift, so it may change. */
export class PenRouter<Id extends string> {
  private state: State<Id> | null = null

  private targets: () => Target<Id>[]

  constructor(targets: () => Target<Id>[]) {
    this.targets = targets
  }

  push(samples: PenSample[]): Routed<Id> {
    let out: Routed<Id> = { ink: [], taps: [], cancelled: 0 }
    for (let s of samples) {
      if (s.touching && !this.state) {
        let id = hitTarget(this.targets(), s.x, s.y)
        this.state = id === null ? { kind: "ink" } : s.eraser ? { kind: "ignore" } : { kind: "tap", id, x: s.x, y: s.y }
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

  reset() {
    this.state = null
  }
}

/**
 * Finger presses on the targets: a contact presses the target it lands on,
 * at once, on the down; touch never inks. Feed it the fingers only: what
 * PalmFilter returns from both pen and touch batches.
 */
export class TouchRouter<Id extends string> {
  /** The contacts down, by id: each presses at most once. */
  private contacts = new Set<number>()

  private targets: () => Target<Id>[]

  constructor(targets: () => Target<Id>[]) {
    this.targets = targets
  }

  push(samples: TouchSample[]): Id[] {
    let presses: Id[] = []
    for (let s of samples) {
      if (!s.touching) {
        this.contacts.delete(s.id)
        continue
      }
      if (this.contacts.has(s.id)) continue
      this.contacts.add(s.id)
      let id = hitTarget(this.targets(), s.x, s.y)
      if (id !== null) presses.push(id)
    }
    return presses
  }

  reset() {
    this.contacts.clear()
  }
}
