// A SolidRT subtree as pixels in memory, in color: for the clipboard, a
// file, or a model that reads handwriting. Apart from the mirror, whose page
// also has the buttons, and which captures for the tablet, in gray.
//
// The subtree is mounted only while a capture is under way, so it costs
// nothing in between.

import { createSignal, flush, onCleanup, Show, untrack } from "solid-js"
import { displayScale, type Element } from "@solidrt/core"
import { captureSnapshot } from "@solidrt/core/gpu"
import { fitPixels, type Pixels } from "../pixels.ts"

/** The size of the image that {@link createPageCapture} makes, in pixels. */
export type CaptureSize = { width: number; height: number }

/** The capture that {@link createPageCapture} makes. */
export type PageCapture = ReturnType<typeof createPageCapture>

/**
 * Makes an image of a part of the component tree, for example only the ink.
 * Put that part in `<page.Capture>`, and call `page.capture()`. Call this
 * function in a component body.
 *
 * `size` is the size of the image. If you give a function, the capture follows
 * its signals.
 */
export function createPageCapture(size: CaptureSize | (() => CaptureSize)) {
  let sizeNow = typeof size === "function" ? size : () => size
  let [captures, setCaptures] = createSignal(0)
  let node: { id: number } | undefined

  // What the app wrote so far lands with the mount: the capture has it.
  async function capture(): Promise<Pixels> {
    // Out of the caller first: called from an effect, flush() would do nothing.
    await Promise.resolve()
    if (!node) throw new Error("remlink: mount <Capture> before you call capture()")
    setCaptures(n => n + 1)
    try {
      flush()
      let { width, height } = untrack(sizeNow)
      // At a fractional display scale the snapshot can be a pixel off.
      return fitPixels(await captureSnapshot(node.id), width, height)
    } finally {
      setCaptures(n => n - 1)
    }
  }

  // Inside the window, clipped to a pixel and transparent, as the mirror's.
  function Capture(props: { children: Element }) {
    onCleanup(() => (node = undefined))
    return (
      <view position="absolute" left={0} top={0} width={1} height={1} overflow="hidden" opacity={0} pointerEvents="none">
        <view
          position="absolute"
          left={0}
          top={0}
          width={sizeNow().width / displayScale()}
          height={sizeNow().height / displayScale()}
          designSize={[sizeNow().width, sizeNow().height]}
          overflow="hidden"
          ref={el => (node = el)}
        >
          <Show when={captures() > 0}>{props.children}</Show>
        </view>
      </view>
    )
  }

  return {
    /**
     * Resolves to the image, in color. It contains all changes that you made
     * before the call. Areas without content are transparent. Rejects when
     * `Capture` is not mounted. The app waits for the GPU, so do not call it
     * for each frame.
     */
    capture,
    /**
     * The component that contains the content of the image. Mount it one time,
     * below a parent with layout such as `<view>`. It is not visible in the
     * window. Its children exist only during a capture.
     */
    Capture,
  }
}
