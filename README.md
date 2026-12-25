# remlink

Use a reMarkable 2 as a pen tablet and second screen for a program on your
computer. The tablet runs a small server in place of its own UI; the
computer reaches it over SSH (USB or WiFi), receives pen samples (position,
pressure, tilt, eraser) and touches (every finger, with pressure and
contact size) and sends grayscale images back, for the whole screen or any
rectangle of it.

The host side is TypeScript built on web-standard APIs (`Uint8Array`,
`DataView`, `TextEncoder`, `TextDecoder`, `CompressionStream`, web streams),
and runs under Bun, Deno, Node (22.18 or later, which runs the `.ts` sources
itself) or any runtime that has them. The sources use only TypeScript that
erases to JavaScript (no enums, namespaces or parameter properties;
`bun run check` enforces it), so stripping the types is all a runtime or
bundler has to do.

## Contents

- `device/`: the server, `remlink-server` (C++17, Qt 6 from the reMarkable
  SDK), and its launcher `run.sh`, which freezes the stock UI (xochitl) for
  the session and always brings it back. The server draws xochitl's screen
  back before it quits, so xochitl resumes where it was, without its loading
  screen or the passcode (the header of `run.sh` has the details).
- `docs/protocol.md`: the wire protocol, binary and length-prefixed, over
  the SSH session's stdin and stdout.
- `src/`, the host side, one module per export:
  - `remlink/protocol`: frame encoders, `FrameDecoder`, the `ENCODING` and
    `WAVEFORM` constants, and gray helpers (`rgbaToGray`, `cropGray` for a
    rect's bytes out of a screen of gray). Also the server's side, for tests
    and fakes: `encodeHello`, `encodePen`, `encodeTouch`, `encodeAck` and
    `HostFrameDecoder`.
  - `remlink/link`: `createLink`, a session with reconnects and host
    fallback, status listeners, `onPen`, `onTouch` (see "Touch"), `onHello`,
    `setInk` (see "Ink"), `sendImage` (any rectangle of the screen, with
    an optional fast `WAVEFORM` for video or animation; resolves true once
    the panel has shown it, so awaiting it paces the sender to the panel,
    and false if the link dropped first or there is none: keep that area
    dirty), `sendPage` (the whole screen) and `clear`, then `disconnect`
    (asks the server to quit, which restores the tablet's UI) or `dispose`
    (kills it at once, for teardown). You supply `spawn(target)`, which
    starts `ssh ...target.sshArgs` (or a fake: `target.host` and
    `target.command` name what to start) and returns its stdin, stdout and
    stderr as web streams; `log` receives the server's log lines (default
    `console.log`), `remoteCommand` overrides the launcher path on the
    tablet, and `installHint` tells your user how to install the server when
    the tablet has none.
  - `remlink/strokes`: `StrokeBuilder`, pen samples to pressure-width
    polyline chunks (the same width mapping as the server's own ink), and
    how far the server's ink reaches: `MAX_INK_REACH`, `inkBox` (see "Ink").
  - `remlink/touch`: `PalmFilter`, pen and touch samples in, the fingers'
    samples out (see "Touch").
  - `remlink/targets`: `PenRouter` and `TouchRouter`, the input routed to a
    page's buttons, and `inkAreaWithout`, the ink area that leaves them out
    (see "Targets").
  - `remlink/rect`: `inRect`, `union`, `grow`, `clip` and `subtract` on
    `Rect`.
  - `remlink/orientation`: the screen as the viewer holds the tablet, and
    positions, rects and samples mapped between it and the tablet's pixels
    (see "A turned page").
  - `remlink/gray-zlib`: page RGBA to the zlib gray IMAGE payload (turned
    back to the tablet's pixels for a landscape page), and `deflate` for
    gray already at hand.
  - `remlink/pixels`: crop or pad a page to the exact screen size.
  - `remlink/testing`: `fakeServer`, a fake tablet for an app's tests (see
    "Testing an app").
- `device/tools/client.ts`: a raw-protocol test client for the server
  (`bun run device:client [host] [--demo SECONDS] [--env NAME=VALUE ...]`;
  it prints every pen stroke and touch; type `p` pattern, `r` rectangle,
  `c` clear, `i` toggle ink, `a` ink only in a box, `q` quit).
- `device/probe/`: prints the screen-mode types and values the stock e-paper
  library (`libqsgepaper.so`, which ships no header) exposes. `EpaperMode`
  calls that library with these values; re-run the probe after a firmware
  update to check they still hold (see "Device setup").

## Usage

Install it from GitHub; the package is its TypeScript sources, with no
build step:

```sh
bun add github:antoinevanwel/remlink
```

To put the server on the tablet from a project that depends on remlink, run
`sh node_modules/remlink/device/deploy.sh [host]`: it downloads the prebuilt
server (see "Device setup"). Building the server is done from a clone of this
repository.

```ts
import { createLink, USB_HOST } from "remlink/link"

let link = createLink({
  hosts: () => [USB_HOST, "my-tablet-wifi"], // SSH destinations, tried in order
  spawn: ({ sshArgs }) => {
    let p = Bun.spawn(["ssh", ...sshArgs], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    return {
      stdin: new WritableStream({ write: c => void (p.stdin.write(c), p.stdin.flush()) }),
      stdout: p.stdout,
      stderr: p.stderr,
      kill: () => p.kill(),
      status: async () => ({ code: await p.exited }),
    }
  },
  installHint: "run `sh node_modules/remlink/device/deploy.sh`",
})
link.onStatus(s => console.log(s.state))
link.onPen(samples => { /* ... */ })
link.onTouch(samples => { /* ... */ })
link.connect()
```

## Ink

The server draws the pen's ink itself, so writing has no lag; the PC gets the
same strokes as samples and draws them into its own copy of the page. Where
the server does that is yours to say, with `link.setInk`:

```ts
link.setInk(true)   // on the whole screen: how a server starts
link.setInk(false)  // nowhere: the PC alone paints
link.setInk([{ x: 0, y: 1400, w: 1404, h: 320 }])  // in a writing box
```

With rectangles, a stroke is ink if the pen comes down inside one, and it
is drawn only as far as it stays inside them. A stroke that starts anywhere
else, on a button of your page, leaves no mark, and the panel does not
switch to its pen mode there. The pen is reported everywhere all the same:
`onPen` still gets the tap on the button.

The link keeps the setting. Call `setInk` whenever the page changes, also
before the link is up: every server it connects to is told, a new one
starting with ink everywhere. Rectangles need a server that says `proto` 3
or more in its HELLO; an older one draws ink on the whole screen.

The server's ink is on the tablet only, so a page that does not keep a
stroke has to paint over it. Every pixel the server changes, the eraser's
white included, lies within `MAX_INK_REACH` (12 px) of the line through a
stroke's samples: the union of `inkBox(s.x, s.y)` over its touching samples,
snapped out with `clip`, is the area to repaint.

```ts
import { inkBox } from "remlink/strokes"
import { clip, union, type Rect } from "remlink/rect"

let stray: Rect | null = null
link.onPen(samples => {
  for (let s of samples) if (s.touching) stray = union(stray, inkBox(s.x, s.y))
})
// later: repaint clip(stray, 1404, 1872), then stray = null
```

## Targets

`PenRouter` and `TouchRouter` route input to a page's buttons, given as
`{ id, rect }` targets. A pen-down on a target is a tap, fired at lift if
the pen is still on it; a stroke that starts anywhere else is ink, also
where it crosses a target, which matches how the server settles ink at
pen-down. A finger taps the same way, at lift: the target it went down on,
if that target is under the point where the finger left the glass (the
lift sample's own position). Neither takes a `cancelled` end for a tap.
Taps wait for the lift because the hand that holds the pen can land before
the pen comes in range: `PalmFilter` ends that contact `cancelled` only
once the pen does, and a press on the down would have fired by then.
`inkAreaWithout` gives the screen without the targets as rectangles for
`setInk`, so the server leaves no ink on them; call it again whenever the
targets change. It keeps a margin of a pixel around each target (the
`margin` argument), so that no pen-down that taps a target is inked, the
server rounding the pen's position where the router does not.

Neither router has a slop: a finger, less precise than the pen, gets one
by growing the targets' rects (`grow` from `remlink/rect`). On a page with
ink, grow them for `TouchRouter` only. `PenRouter` and `inkAreaWithout`
take the targets as they are: the grown list in `inkAreaWithout` would take
the slop out of the ink area too, and in `PenRouter` alone it would make a
pen-down in the slop a tap to the router and ink to the server.

```ts
import { PenRouter, TouchRouter, inkAreaWithout } from "remlink/targets"
import { grow } from "remlink/rect"
import { StrokeBuilder } from "remlink/strokes"

let targets = () => [{ id: "clear", rect: { x: 1200, y: 40, w: 160, h: 80 } }]
link.setInk(inkAreaWithout(targets(), 1404, 1872))
let pen = new PenRouter(targets)
let touch = new TouchRouter(() => targets().map(t => ({ ...t, rect: grow(t.rect, 24) }))) // 24 px of slop
let strokes = new StrokeBuilder()
link.onPen(samples => {
  let { ink, taps } = pen.push(samples)
  strokes.push(ink) // draw what it returns
  for (let id of taps) press(id)
  for (let id of touch.push(palm.pen(samples))) press(id)
})
link.onTouch(samples => {
  for (let id of touch.push(palm.touch(samples))) press(id)
})
```

## A turned page

remlink speaks the tablet's own portrait pixels, HELLO's `width` x `height`
(1404 x 1872): images go out in them and samples come back in them. A page
shown turned works in the viewer's pixels instead, and `remlink/orientation`
maps between the two. `"landscape"` is the tablet turned a quarter
clockwise, its left edge on top; `grayZlib(rgba, w, h, "landscape")` takes
the viewer's pixels the same way. Positions are continuous, like the
samples: edges, not pixel indices. `penToViewer` turns the pen's
`tiltX` / `tiltY` with its position.

```ts
import { penToViewer, rectToTablet, touchToViewer, viewerSize, type Orientation } from "remlink/orientation"

let o: Orientation = "landscape"
const W = 1404, H = 1872 // HELLO's width and height
let view = viewerSize(o, W, H) // 1872 x 1404: lay the page out in this
// The targets in the viewer's pixels; the routers then work in them too.
let targets = () => [{ id: "clear", rect: { x: 1680, y: 40, w: 160, h: 80 } }]
link.setInk(inkAreaWithout(targets(), view.width, view.height).map(r => rectToTablet(o, r, W, H)))
link.onPen(samples => {
  let turned = samples.map(s => penToViewer(o, s, W, H))
  let { ink, taps } = pen.push(turned)
  // ...
})
link.onTouch(samples => {
  for (let id of touch.push(palm.touch(samples).map(s => touchToViewer(o, s, W, H)))) press(id)
})
// A dirty rect of the page, in the viewer's pixels, goes out at rectToTablet(o, dirty, W, H).
```

## Touch

`onTouch` receives batches of `TouchSample`: `id`, `x`, `y` (screen pixels),
`pressure` (0..1), `size` and `touching`, with `t` on the clock of the pen
samples. Fingers that are down together have different `id`s; a contact
ends with one sample whose `touching` is false, where the finger lifted.

The server reports what the touchscreen sees, and a palm resting on the
screen while the pen writes is a contact like any other. `PalmFilter` tells
the fingers from it by the pen: a contact that starts while the pen is in
range, or within half a second after it left, is the hand, and so is one
that is down when the pen comes in range. Give it every pen and touch batch;
both calls return the fingers' samples.

```ts
import { PalmFilter } from "remlink/touch"
import type { TouchSample } from "remlink/protocol"

let palm = new PalmFilter()
let fingers = new Map<number, TouchSample>() // the fingers down, by id
function onFingers(samples: TouchSample[]) {
  for (let s of samples) {
    if (s.touching) fingers.set(s.id, s)
    else {
      fingers.delete(s.id)
      if (!s.cancelled) tap(s.x, s.y) // a finger lifted here
    }
  }
}
link.onPen(samples => onFingers(palm.pen(samples)))
link.onTouch(samples => onFingers(palm.touch(samples)))
```

A last sample with `cancelled` set ends a contact that did not lift: the
filter found it to be the hand, or the link dropped (or `disconnect()` was
called) while it was down. The link ends every open contact that way, and
the pen's stroke with a sample that is neither touching nor in range and
`cancelled` too, so nothing stays down across a reconnect. A tap is a lift:
check `cancelled` before taking the end of a contact or a stroke for one.
Touch needs a server that says `proto` 2 or more in its HELLO; an older one
sends none.

## Testing an app

`fakeServer()` from `remlink/testing` is a tablet for tests: pass its `spawn`
to `createLink`. Each session it starts greets with HELLO, ACKs every IMAGE,
quits on BYE and records the frames the PC sends, decoded (`received`:
`image` with its rect, encoding, waveform and data, `setInk`, `clear`,
`bye`, `ping`). It sends pen and touch samples, unset fields filled in, and
drops the link with `drop()` or `exit(code)`. Options make it greet or ACK
only when told to, stay up after BYE, make hosts unreachable, or have no
server installed.

```ts
import { createLink } from "remlink/link"
import { fakeServer } from "remlink/testing"

let tablet = fakeServer()
let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
link.connect()
let session = await tablet.waitForSession()
tablet.pen([{ x: 100, y: 200, touching: true }, { x: 100, y: 200 }]) // a tap
await session.until(frames => frames.some(f => f.type === "image"))
tablet.drop() // the link drops; the next session is waitForSession(2)
```

## Device setup

Prerequisites: key-based SSH access to the tablet (the link uses
`BatchMode=yes`). The scripts reach the tablet at the host you pass, else
`REMLINK_HOST`, else its USB address `root@10.11.99.1`. An alias in
`~/.ssh/config` is the easy way to pin the key, and to add the tablet's WiFi
address (`HostKeyAlias 10.11.99.1` lets both share one host key).

```sh
bun run device:deploy [host]     # copy the server and run.sh to /home/root/remlink
bun run device:client [host]     # try it: prints HELLO and pen strokes
```

`device:deploy` downloads the prebuilt server of the package's version from
its GitHub Release (a `vX.Y.Z` tag publishes one), so no SDK is needed.
`REMLINK_SERVER=path/to/remlink-server` deploys another server binary instead.
To build the server yourself:

```sh
bun run device:sdk               # once: the reMarkable SDK into device/sdk/ (1.4 GB)
bun run device:build             # cross-compile it
bun run device:deploy-build [host]  # deploy that build instead of the release
```

`device/sdk.sh` pins the toolchain for firmware 3.29.1.0 (its server also
runs on 3.29.2.1); its header says how to install another. `REMARKABLE_SDK`
points `device:build` at an SDK installed elsewhere. The SDK bakes in the
absolute path it was installed to: after moving or renaming the project,
delete `device/sdk/` and `device/build/` and run `device:sdk` again.

The server reads these environment variables (pass them with the test
client's `--env`):

- `REMLINK_PEN_STRATEGY`: how ink switches the e-paper to its fast pen mode,
  `item` (default), `global` or `off` (see `device/src/EpaperMode.h`).
  `REMLINK_NO_PEN_MODE` set means `off`. `off` also ignores the IMAGE
  waveform: every image is refreshed in grays.
- `REMLINK_PEN_DEVICE`: the pen's input device (default `/dev/input/event1`).
- `REMLINK_PEN_MAP`: how the digitizer axes map to screen x,y, two of `u`,
  `v`, `1-u`, `1-v` (default `v,1-u`, the rM2's).
- `REMLINK_TOUCH_DEVICE`: the touchscreen's input device (default
  `/dev/input/event2`). Without one the session runs without touch.
- `REMLINK_TOUCH_MAP`: the same for the touchscreen's axes (default `u,1-v`,
  the rM2's).
- `REMLINK_GRAB_DEVICES`: input devices the server does not read, grabbed for
  the session all the same so the thawed xochitl doesn't replay their input
  (default `/dev/input/event0`, the power key). The pen and the touchscreen
  are grabbed by their readers.

`run.sh` sets `REMLINK_FROZEN_XOCHITL` and `REMLINK_RESTORED_MARKER` itself.

After a firmware update, check the server's log (its stderr) at the start of
a session: `captured xochitl's screen` means the screen restore still
works. If it says `cannot restore xochitl's screen`, the session still
runs, but xochitl is restarted at the end (loading screen, passcode).

To run the probe:

```sh
. device/sdk/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi
cmake -S device/probe -B device/probe/build && cmake --build device/probe/build
scp device/probe/build/epaper_probe <host>:/tmp/ && ssh <host> /tmp/epaper_probe
```

## Development

```sh
bun test         # protocol, strokes, rects, orientation, gray-zlib, the palm filter, targets, and the link against the fake server
bun run check    # typecheck
```

Keep `device/src/protocol.h` and `src/protocol.ts` in step with
`docs/protocol.md`.
