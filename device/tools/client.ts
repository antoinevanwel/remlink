// Test client for remlink-server:
//   bun device/tools/client.ts [host] [--demo SECONDS] [--env NAME=VALUE ...]
// host: an SSH destination, else $REMLINK_HOST, else the USB address.
// Starts the server over SSH, prints HELLO, one line per pen stroke and one
// per touch (a finger from down to up).
// Interactive keys (type + Enter): p = test pattern, r = a rectangle (a
// partial update, sent raw), c = clear, i = toggle local ink, a = ink only
// in a box (drawn at the bottom of the screen), q = quit (BYE).
// --demo sends the pattern, logs strokes and touches for SECONDS, then quits
// on its own.
import { deflateSync } from "node:zlib"
import { REMOTE_RUN, USB_HOST } from "../../src/link.ts"
import {
  ENCODING,
  FrameDecoder,
  encodeBye,
  encodeClear,
  encodeImage,
  encodeSetInk,
  type PenSample,
  type TouchSample,
} from "../../src/protocol.ts"

let args = process.argv.slice(2)
let demoIdx = args.indexOf("--demo")
let demoSeconds = demoIdx >= 0 ? Number(args[demoIdx + 1] ?? 20) : 0
if (demoIdx >= 0) args.splice(demoIdx, 2)
let env: string[] = []
for (let i = args.indexOf("--env"); i >= 0; i = args.indexOf("--env")) env.push(...args.splice(i, 2).slice(1))
let host = args[0] ?? process.env.REMLINK_HOST ?? USB_HOST
// ssh hands its arguments to the remote shell as one command line.
let shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

let proc = Bun.spawn(["ssh", "-T", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=2", host, ...(env.length ? ["env", ...env.map(shellQuote)] : []), REMOTE_RUN], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "pipe",
})

let screen = { width: 1404, height: 1872 }
let seq = 0
let sentAt = new Map<number, number>()
let ink = true

function send(bytes: Uint8Array) {
  proc.stdin.write(bytes)
  proc.stdin.flush()
}

/** White page, a border, black squares in the corners, gray bars in the middle. */
function testPattern(w: number, h: number): Uint8Array {
  let g = new Uint8Array(w * h).fill(255)
  let fill = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++) g.fill(v, y * w + x0, y * w + x1)
  }
  fill(20, 20, w - 20, 24, 0)
  fill(20, h - 24, w - 20, h - 20, 0)
  fill(20, 20, 24, h - 20, 0)
  fill(w - 24, 20, w - 20, h - 20, 0)
  let s = 80
  for (let [x, y] of [[40, 40], [w - 40 - s, 40], [40, h - 40 - s], [w - 40 - s, h - 40 - s]]) fill(x, y, x + s, y + s, 0)
  let bars = 16, bw = Math.floor((w - 200) / bars)
  for (let i = 0; i < bars; i++) fill(100 + i * bw, h / 2 - 60, 100 + (i + 1) * bw, h / 2 + 60, Math.round((i * 255) / (bars - 1)))
  return g
}

function sendPattern() {
  let { width: w, height: h } = screen
  let raw = testPattern(w, h)
  let z = deflateSync(raw)
  let s = ++seq
  sentAt.set(s, performance.now())
  send(encodeImage(s, { x: 0, y: 0, w, h }, z, ENCODING.ZLIB))
  console.log(`> IMAGE #${s} ${w}x${h}: ${raw.length} bytes raw, ${z.length} zlib`)
}

/** Draws a frame around the bottom fifth of the screen and makes its inside the server's only ink area. */
function sendInkBox() {
  let x = 40, w = screen.width - 80, h = Math.floor(screen.height / 5), y = screen.height - h - 40
  let g = new Uint8Array(w * h).fill(255)
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) if (r < 4 || r >= h - 4 || c < 4 || c >= w - 4) g[r * w + c] = 0
  let s = ++seq
  sentAt.set(s, performance.now())
  send(encodeImage(s, { x, y, w, h }, g, ENCODING.RAW))
  let area = { x: x + 4, y: y + 4, w: w - 8, h: h - 8 }
  send(encodeSetInk(true, [area]))
  ink = true
  console.log(`> SET_INK: only in ${area.w}x${area.h} at ${area.x},${area.y} (strokes that start in the box, clipped to it)`)
}

let rects = 0
/** A 400x300 box (gray ramp, black border) at a new spot each time: only that rectangle refreshes. */
function sendRect() {
  let w = 400, h = 300
  let x = 100 + ((rects * 230) % (screen.width - w - 200))
  let y = 150 + ((rects * 370) % (screen.height - h - 300))
  rects++
  let g = new Uint8Array(w * h)
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) g[r * w + c] = r < 6 || r >= h - 6 || c < 6 || c >= w - 6 ? 0 : Math.round((c / (w - 1)) * 255)
  let s = ++seq
  sentAt.set(s, performance.now())
  send(encodeImage(s, { x, y, w, h }, g, ENCODING.RAW))
  console.log(`> IMAGE #${s} rect ${w}x${h} at ${x},${y}: ${g.length} bytes raw`)
}

let stroke: { start: PenSample; last: PenSample; n: number; maxP: number } | null = null
let strokes = 0
function onPen(s: PenSample) {
  if (s.touching) {
    if (!stroke) stroke = { start: s, last: s, n: 0, maxP: 0 }
    stroke.last = s
    stroke.n++
    stroke.maxP = Math.max(stroke.maxP, s.pressure)
  } else if (stroke) {
    let { start, last, n, maxP } = stroke
    let f = (p: PenSample) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`
    console.log(
      `stroke ${++strokes}${start.eraser ? " [eraser]" : ""}: ${f(start)} -> ${f(last)}, ${n} samples, ` +
        `${last.t - start.t} ms, max pressure ${maxP.toFixed(2)}, tilt ${last.tiltX}/${last.tiltY}`,
    )
    stroke = null
  }
}

/** Contacts that are down, by id. */
let contacts = new Map<number, { start: TouchSample; n: number; maxP: number; maxSize: number }>()
let touches = 0
function onTouch(s: TouchSample) {
  let c = contacts.get(s.id)
  if (s.touching) {
    if (!c) contacts.set(s.id, (c = { start: s, n: 0, maxP: 0, maxSize: 0 }))
    c.n++
    c.maxP = Math.max(c.maxP, s.pressure)
    c.maxSize = Math.max(c.maxSize, s.size)
  } else if (c) {
    contacts.delete(s.id)
    let f = (p: TouchSample) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`
    console.log(
      `touch ${++touches} [finger ${s.id}${contacts.size ? `, ${contacts.size} more down` : ""}]: ${f(c.start)} -> ${f(s)}, ${c.n} samples, ` +
        `${s.t - c.start.t} ms, max pressure ${c.maxP.toFixed(2)}, max size ${c.maxSize}`,
    )
  }
}

let decoder = new FrameDecoder()
let helloSeen = Promise.withResolvers<void>()
;(async () => {
  for await (let chunk of proc.stdout) {
    for (let f of decoder.push(chunk)) {
      if (f.type === "hello") {
        screen = { width: f.width, height: f.height }
        console.log(`< HELLO proto ${f.proto}, screen ${f.width}x${f.height}, firmware ${f.firmware}, server ${f.server}`)
        helloSeen.resolve()
      } else if (f.type === "pen") {
        for (let s of f.samples) onPen(s)
      } else if (f.type === "touch") {
        for (let s of f.samples) onTouch(s)
      } else if (f.type === "power") {
        console.log("< POWER (the power button)")
      } else if (f.type === "ack") {
        let t0 = sentAt.get(f.seq)
        console.log(`< ACK #${f.seq}${t0 ? ` after ${Math.round(performance.now() - t0)} ms` : ""}`)
      }
    }
  }
})()
;(async () => {
  for await (let chunk of proc.stderr) process.stderr.write(`[server] ${new TextDecoder().decode(chunk)}`)
})()

proc.exited.then(code => {
  console.log(`server session ended (exit ${code})`)
  // Let stdout drain before exiting; an immediate exit can drop buffered lines.
  setTimeout(() => process.exit(0), 100)
})

await helloSeen.promise
if (demoSeconds > 0) {
  sendPattern()
  console.log(`demo: draw on the tablet, or touch it, for ${demoSeconds} s ...`)
  await Bun.sleep(demoSeconds * 1000)
  send(encodeBye())
} else {
  console.log("keys: p = test pattern, r = rectangle, c = clear, i = toggle ink, a = ink only in a box, q = quit")
  for await (let line of console) {
    let k = line.trim()
    if (k === "p") sendPattern()
    else if (k === "r") sendRect()
    else if (k === "c") send(encodeClear())
    else if (k === "i") send(encodeSetInk((ink = !ink))), console.log(`ink ${ink ? "on, everywhere" : "off"}`)
    else if (k === "a") sendInkBox()
    else if (k === "q") send(encodeBye())
  }
}
