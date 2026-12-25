// Tells fingers from the hand that holds the pen.
//
// The touchscreen reports a resting palm like any finger. What gives it away
// is the pen: where the pen is in range, the hand that holds it is on the
// screen or about to be. So a contact is a palm when it starts while the
// pen is in range or within `palmMs` after it left (the hand lifts after
// the pen does), and a finger's contact becomes one when the pen comes in
// range while it is down (the hand landed first).
//
// Feed it every pen batch and every touch batch as they come; both return
// the fingers' samples, to handle the same way. Times are the samples' `t`,
// one clock for pen and touch.

import type { PenSample, TouchSample } from "./protocol.ts"

/** How long after the pen leaves the hover area a new contact still is the resting palm. */
export const PALM_MS = 500

export class PalmFilter {
  /** The contacts down: a finger's last sample, or null for a palm. */
  private contacts = new Map<number, TouchSample | null>()
  private penInRange = false
  private penLeftAt = -Infinity

  private palmMs: number

  constructor(palmMs = PALM_MS) {
    this.palmMs = palmMs
  }

  /**
   * The pen's samples: its range is the palm signal. Returns a last sample,
   * `cancelled`, for every finger contact the pen's arrival shows to be the
   * hand: it was never a touch.
   */
  pen(samples: PenSample[]): TouchSample[] {
    let out: TouchSample[] = []
    for (let s of samples) {
      if (s.inRange && !this.penInRange) {
        for (let [id, last] of this.contacts) {
          if (!last) continue
          out.push({ ...last, t: s.t, pressure: 0, size: 0, touching: false, cancelled: true })
          this.contacts.set(id, null)
        }
      }
      if (this.penInRange && !s.inRange) this.penLeftAt = s.t
      this.penInRange = s.inRange
    }
    return out
  }

  /** The touchscreen's samples in, those of the fingers out, unchanged. */
  touch(samples: TouchSample[]): TouchSample[] {
    let out: TouchSample[] = []
    for (let s of samples) {
      let known = this.contacts.get(s.id)
      if (known === undefined) {
        if (!s.touching) continue // the end of a contact never seen to start
        let palm = this.penInRange || s.t - this.penLeftAt < this.palmMs
        this.contacts.set(s.id, palm ? null : s)
        if (!palm) out.push(s)
      } else {
        if (s.touching) this.contacts.set(s.id, known ? s : null)
        else this.contacts.delete(s.id)
        if (known) out.push(s)
      }
    }
    return out
  }

  /** Forgets the contacts and the pen, without a word about them. */
  reset() {
    this.contacts.clear()
    this.penInRange = false
    this.penLeftAt = -Infinity
  }
}
