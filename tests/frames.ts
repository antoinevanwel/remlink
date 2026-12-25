// What the fake tablet received, read back for the bridge's tests.

import type { HostFrame } from "../src/protocol.ts"
import type { FakeSession } from "../src/testing.ts"

export type Image = Extract<HostFrame, { type: "image" }>

/** The IMAGE frames a session got, in order. */
export function images(session: FakeSession): Image[] {
  return session.received.filter((f): f is Image => f.type === "image")
}

/** The gray bytes of a ZLIB image, rect.w x rect.h. */
export async function inflate(image: Image): Promise<Uint8Array> {
  let raw = new Blob([image.data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("deflate"))
  return new Uint8Array(await new Response(raw).arrayBuffer())
}

/** The gray at (x, y) of the tablet's screen, from an image that covers it. */
export function grayAt(image: Image, gray: Uint8Array, x: number, y: number): number {
  let r = image.rect
  if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) throw new Error(`${x},${y} is not in the image's rect`)
  return gray[(y - r.y) * r.w + (x - r.x)]
}
