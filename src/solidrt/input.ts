// The tablet's pen and fingers, wired to a page with ink and buttons: the
// pen inks the page or taps its targets, a finger taps them, and the hand
// that holds the pen does nothing. It is PalmFilter, PenRouter, TouchRouter,
// inkAreaWithout and createTabletInk in the order they need. An app that
// wants another order, or no ink, wires the parts itself.
//
// Call createTabletInput() in a component body; it listens to the link
// until the component unmounts. It works in the viewer's pixels
// (remlink/orientation), as the mirror does: the targets are given in them,
// and the strokes and clear()'s area come out in them.

import { createEffect, createMemo, onSettled } from "solid-js"
import type { Link } from "../link.ts"
import { penToViewer, rectToTablet, touchToViewer, viewerSize, type Orientation } from "../orientation.ts"
import type { PenSample, Rect } from "../protocol.ts"
import { grow } from "../rect.ts"
import { inkAreaWithout, PenRouter, TouchRouter, type Target } from "../targets.ts"
import { PalmFilter } from "../touch.ts"
import { createTabletInk } from "./ink.tsx"

/** The options of {@link createTabletInput}. */
export type TabletInputOptions<Id extends string> = {
  /** The link that gives the input: a `TabletLink` or a plain `Link`. */
  link: Pick<Link, "setInk" | "onHello" | "onPen" | "onTouch">
  /** The width of the tablet's screen in its own pixels. */
  width: number
  /** The height of the tablet's screen in its own pixels. */
  height: number
  /**
   * How the viewer holds the tablet. Use the same value as for the mirror. The
   * default is `"portrait"`. If you give a function, the input follows its
   * signals.
   */
  orientation?: Orientation | (() => Orientation)
  /**
   * The buttons of the page, in the viewer's pixels. If you give a function,
   * the input follows its signals. When the targets change, the ink area
   * changes also.
   */
  targets: Target<Id>[] | (() => Target<Id>[])
  /**
   * The parts of the page where the pen makes ink, in the viewer's pixels. The
   * default is the full page. A stroke that starts outside them is not ink,
   * but it can tap a target. The server does not draw ink outside them or on
   * the targets. If you give a function, the input follows its signals.
   */
  inkArea?: Rect[] | (() => Rect[])
  /**
   * The distance around a target at which a finger still taps it, in pixels.
   * The default is 24. A finger is less accurate than the pen, so the pen has
   * no slop. If a finger is on one target and in the slop of a different
   * target, it taps the target that it is on.
   */
  slop?: number
  /** Gets the `id` of each target that the pen or a finger taps. */
  onTap: (id: Id) => void
}

/** The input that {@link createTabletInput} makes. */
export type TabletInput = ReturnType<typeof createTabletInput>

/**
 * Connects the pen and the fingers to a page with ink and buttons. It calls
 * `setInk` itself, so the server does not draw ink on the targets. When the
 * component unmounts, the link keeps the last ink area.
 */
export function createTabletInput<Id extends string>(options: TabletInputOptions<Id>) {
  let { link, width, height } = options
  let slop = options.slop ?? 24
  let orientationOption = options.orientation
  let orientation = typeof orientationOption === "function" ? orientationOption : () => orientationOption ?? "portrait"
  let targetsOption = options.targets
  let targets = createMemo(() => (typeof targetsOption === "function" ? targetsOption() : targetsOption))
  let inkAreaOption = options.inkArea
  let inkArea = inkAreaOption && createMemo(() => (typeof inkAreaOption === "function" ? inkAreaOption() : inkAreaOption))
  // The first hit counts: the targets themselves go before their slop.
  let fingerTargets = createMemo(() => [...targets(), ...targets().map(t => ({ ...t, rect: grow(t.rect, slop) }))])

  let ink = createTabletInk()
  let palm = new PalmFilter()
  let pen = new PenRouter(targets, inkArea)
  let touch = new TouchRouter(fingerTargets)

  // The server inks the ink area but not the targets, so a tap leaves no mark.
  // The link keeps it for every server it connects to.
  createEffect(
    () => {
      let o = orientation()
      let viewer = viewerSize(o, width, height)
      return inkAreaWithout(targets(), viewer.width, viewer.height, undefined, inkArea?.()).map(r => rectToTablet(o, r, width, height))
    },
    area => link.setInk(area),
  )

  // The last pen sample, and the orientation it was turned with.
  let last: { sample: PenSample; orientation: Orientation } | null = null

  function onPen(samples: PenSample[]) {
    let o = orientation()
    // Turned mid-stroke: end the stroke where it was, or it goes on in a
    // line across the page to where that point is now.
    if (last && last.orientation !== o && last.sample.touching) {
      ink.push([{ ...last.sample, pressure: 0, touching: false, inRange: false }])
    }
    let turned = samples.map(s => penToViewer(o, s, width, height))
    let sample = turned.at(-1)
    if (sample) last = { sample, orientation: o }
    // The pen's arrival can show a finger that is down to be the hand: its
    // contact ends cancelled, which taps nothing.
    touch.push(palm.pen(turned))
    let routed = pen.push(turned)
    ink.push(routed.ink)
    for (let id of routed.taps) options.onTap(id)
  }

  onSettled(() => {
    let off = [
      // The samples' clock starts again with every server: the old one's
      // times say nothing about the hand.
      link.onHello(() => palm.reset()),
      link.onPen(onPen),
      link.onTouch(samples => {
        let o = orientation()
        for (let id of touch.push(palm.touch(samples.map(s => touchToViewer(o, s, width, height))))) options.onTap(id)
      }),
    ]
    return () => {
      for (let f of off) f()
    }
  })

  return {
    /**
     * A signal with the completed chunks. Give it to `Strokes`, for the tablet
     * and for a window.
     */
    finished: ink.finished,
    /** A signal with the chunk in progress, or `null`. Give it to `Strokes` in a window only. */
    live: ink.live,
    /**
     * A signal with the hover position of the pen, or `null`. Give it to
     * `Strokes` in a window only.
     */
    hover: ink.hover,
    /**
     * Removes all strokes, or only the strokes that you select: with the area
     * where they start, in the viewer's pixels, or with a function that gets the
     * chunks of a stroke. Returns the area to push to the tablet with
     * `requestPush`, or `null` when there was no ink. A stroke in progress
     * stays ink, as on the server, also when it then crosses a target.
     */
    clear: ink.clear,
    /**
     * Removes the last completed stroke, also if it is a stroke of the eraser.
     * Returns the area to push to the tablet with `requestPush`, or `null` when
     * there is no stroke to undo. You cannot undo `clear()`.
     */
    undo: ink.undo,
    /**
     * Puts back the last stroke that `undo()` removed. Returns the area to push
     * to the tablet with `requestPush`, or `null` when there is no stroke to
     * put back. When a new stroke is complete, you cannot redo the older ones.
     */
    redo: ink.redo,
    /** A signal that is `true` when `undo()` can remove a stroke. */
    canUndo: ink.canUndo,
    /** A signal that is `true` when `redo()` can put back a stroke. */
    canRedo: ink.canRedo,
    /**
     * A signal with the area of the stroke in progress, or `null` when there is
     * none. The mirror uses it, if you give the input to its option `ink`.
     */
    strokeArea: ink.strokeArea,
  }
}
