# remlink

[![tests](https://github.com/antoinevanwel/remlink/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/antoinevanwel/remlink/actions/workflows/tests.yml)
[![Made for SolidRT](https://solidrt.com/badge/made-for-solidrt.svg)](https://solidrt.com)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Use a reMarkable 2 as a pen tablet and a second screen for your app.

- **Pen input:** position, pressure, tilt, hover and eraser.
- **Touch input:** each finger, with its pressure and contact size.
- **Images:** send gray images to the full screen or to a rectangle.
- **Local ink:** the tablet draws the pen strokes itself, so there is no lag.

remlink has two parts. A small server runs on the tablet. A TypeScript library
runs on your computer and connects to the server through SSH, by USB or WiFi.
During a session, the server replaces the tablet's own UI. After the session,
the tablet's own UI comes back.

> [!WARNING]
> **Use remlink at your own risk.** remlink is not a product of reMarkable AS,
> and reMarkable AS does not support it. It runs as `root` on your tablet, and it
> uses internal parts of the firmware that can change with each update.
>
> remlink does not replace the firmware. But an error can restart the tablet,
> cause data loss, or make the tablet unusable. Before you use remlink, make a
> backup of your documents, and make sure that you know how to recover the tablet.
>
> There is no warranty. The authors are not liable for damage to your tablet or
> for loss of data. See the [license](LICENSE).

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Guides](#guides): [images](#send-images), [ink](#control-the-ink),
  [touch](#read-touch-input), [buttons](#add-buttons),
  [landscape](#use-landscape-orientation), [tests](#test-your-app)
- [SolidRT](#solidrt)
- [API reference](#api-reference)
- [Server](#server): [deploy](#deploy-the-server),
  [automatic deploy](#let-the-link-deploy-the-server),
  [sessions](#how-a-session-works), [firmware updates](#after-a-firmware-update)
- [Development](#development)
- [License](#license)

## Requirements

- A reMarkable 2.
- SSH access to the tablet with a key. remlink cannot type a password. A SolidRT
  app can [make and install a key itself](docs/solidrt.md#set-up-a-new-tablet).
- Bun, Node 22.18 or later, or a different runtime with the standard web
  APIs (`Uint8Array`, `CompressionStream`, web streams).

The package contains TypeScript sources and has no build step. Your runtime or
bundler must only remove the types.

Node does not remove the types of packages in `node_modules`. With Node, use a
bundler, or a loader such as `tsx`.

## Quick start

1. Install the package:

   ```sh
   bun add https://github.com/antoinevanwel/remlink/releases/download/v0.12.0/remlink-0.12.0.tgz
   ```

   Do not install a git tag (`github:antoinevanwel/remlink#...`). The server is
   not in git, only in the package of the release.

2. Connect the tablet by USB.

3. Install the server on the tablet:

   ```sh
   sh node_modules/remlink/device/deploy.sh
   ```

4. Run this program with Bun:

   ```ts
   import { createLink, USB_HOST } from "remlink/link"
   import { deflate } from "remlink/gray-zlib"

   let link = createLink({
     hosts: () => [USB_HOST],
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

   link.onStatus(status => console.log(status.state))
   link.onPen(samples => console.log(samples.at(-1)))

   // The screen is blank after each connection. Send the page here.
   link.onHello(async ({ width, height }) => {
     let gray = new Uint8Array(width * height).fill(255) // 0 is black, 255 is white
     gray.fill(0, width * 100, width * 110) // a black line
     await link.sendPage(await deflate(gray), width, height)
   })

   link.connect()
   ```

The tablet shows a black line, and you can write on the screen. The program
prints the pen samples. Press Ctrl+C to stop.

To let the tablet's own UI come back in an orderly way, call
`link.disconnect()` before your app exits.

## Guides

The examples use the `link` from the quick start. The screen of a reMarkable 2
is 1404 x 1872 pixels. `Hello` also gives this size.

### Send images

An image is 8-bit gray, one byte for each pixel. Use `sendPage` for the full
screen and `sendImage` for a rectangle.

```ts
import { deflate } from "remlink/gray-zlib"
import { cropGray, ENCODING } from "remlink/protocol"

let rect = { x: 100, y: 200, w: 400, h: 300 }
let data = await deflate(cropGray(gray, 1404, rect)) // gray: the full page
let drawn = await link.sendImage(rect, data, ENCODING.ZLIB)
```

The promise resolves to `true` when the server has drawn the image. Wait for it
before you send the next image. This keeps your app at the speed of the screen.

The promise resolves to `false` when there is no link or when the link drops.
In that case, send the area again later.

For RGBA pixels, use [`grayZlib`](docs/api/gray-zlib.md#grayzlib). For video or animation,
use a fast [`WAVEFORM`](docs/api/protocol.md#waveform).

### Control the ink

The server draws the pen strokes on the tablet. Your app gets the same strokes
as samples, and can draw them into its own copy of the page.

Use `setInk` to set where the server draws:

```ts
link.setInk(true)  // on the full screen (the default)
link.setInk(false) // nowhere
link.setInk([{ x: 0, y: 1400, w: 1404, h: 320 }]) // only in this rectangle
```

These rules apply to rectangles:

- The server draws a stroke only if the stroke starts in a rectangle.
- The server draws only the parts of the stroke that stay in the rectangles.
- `onPen` always gets all samples, also outside the rectangles.

You can call `setInk` at any time. The link keeps the setting and sends it
again after each connection.

#### Remove the ink

If your app does not keep a stroke, it must paint over the ink. `inkBox` gives
the area that the ink can change around one sample. Collect these areas:

```ts
import { inkBox } from "remlink/strokes"
import { clip, union, type Rect } from "remlink/rect"

let dirty: Rect | null = null
link.onPen(samples => {
  for (let s of samples) if (s.touching) dirty = union(dirty, inkBox(s.x, s.y))
})

function takeDirtyArea() {
  let area = dirty && clip(dirty, 1404, 1872) // whole pixels, on the screen
  dirty = null
  return area // send your page again in this area
}
```

### Read touch input

`onTouch` gets samples from all contacts. Contacts that are down at the same
time have different `id` values. The last sample of a contact has `touching`
set to `false`.

A hand that rests on the screen is also a contact. Use `PalmFilter` to remove
it. Give the filter all pen samples and all touch samples. The two methods
return only the samples of the fingers.

```ts
import type { TouchSample } from "remlink/protocol"
import { PalmFilter } from "remlink/touch"

let palm = new PalmFilter()

function onFingers(samples: TouchSample[]) {
  for (let s of samples) {
    if (!s.touching && !s.cancelled) console.log("tap", s.x, s.y)
  }
}

link.onPen(samples => onFingers(palm.pen(samples)))
link.onTouch(samples => onFingers(palm.touch(samples)))
```

The filter ignores a contact in these cases:

- The contact starts while the pen is near the screen.
- The contact starts less than 0.5 s after the pen goes away.
- The contact is down when the pen comes near the screen.

#### Cancelled samples

A last sample with `cancelled` set is not a lift, so do not use it as a tap.
You get one in these cases:

- The filter finds that a contact is the hand.
- The session ends while a contact is down.
- The session ends while the pen is on or near the screen.

A session ends when the link drops, when you call `disconnect()`, or when the user
presses the power button. Thus each contact and each stroke has an end.

### Add buttons

A target is a rectangle with an `id`. `PenRouter` and `TouchRouter` find the
taps on your targets. `inkAreaWithout` keeps the server's ink off them.

```ts
import { grow } from "remlink/rect"
import { StrokeBuilder } from "remlink/strokes"
import { inkAreaWithout, PenRouter, TouchRouter } from "remlink/targets"
import { PalmFilter } from "remlink/touch"

let targets = () => [{ id: "clear", rect: { x: 1200, y: 40, w: 160, h: 80 } }]
// A finger is less accurate than the pen, so make its targets larger.
let touchTargets = () => targets().map(t => ({ ...t, rect: grow(t.rect, 24) }))

let pen = new PenRouter(targets)
let touch = new TouchRouter(touchTargets)
let palm = new PalmFilter()
let strokes = new StrokeBuilder()

link.setInk(inkAreaWithout(targets(), 1404, 1872))

link.onPen(samples => {
  let { ink, taps } = pen.push(samples)
  let update = strokes.push(ink) // draw this on your own page
  for (let id of taps) console.log("pressed", id)
  touch.push(palm.pen(samples)) // cancels the contacts of the hand
})

link.onTouch(samples => {
  for (let id of touch.push(palm.touch(samples))) console.log("pressed", id)
})
```

These rules apply:

- A tap must start and end on the same target. The router reports it at the
  lift.
- A pen stroke that starts outside all targets is ink, also when it crosses a
  target.
- A cancelled contact or stroke is not a tap.
- When the targets change, call `setInk(inkAreaWithout(...))` again.
- To have ink only in a part of the page, give its rectangles to `PenRouter` and
  to `inkAreaWithout`: `new PenRouter(targets, () => [box])` and
  `inkAreaWithout(targets(), 1404, 1872, 1, [box])`.

> [!IMPORTANT]
> Give the larger targets only to `TouchRouter`. `PenRouter` and
> `inkAreaWithout` must get the same, initial targets. If not, the router and
> the server do not agree about what is ink.

### Use landscape orientation

The link always uses the portrait pixels of the tablet. For a landscape page,
turn the tablet a quarter turn clockwise, so that its left edge is at the top.
Use `remlink/orientation` to convert between the tablet's pixels and the
viewer's pixels.

This example changes the [button example](#add-buttons) to landscape:

```ts
import { penToViewer, rectToTablet, touchToViewer, viewerSize } from "remlink/orientation"

const W = 1404, H = 1872 // the size of the tablet, in portrait
let view = viewerSize("landscape", W, H) // 1872 x 1404

// The targets are in the viewer's pixels.
let targets = () => [{ id: "clear", rect: { x: 1680, y: 40, w: 160, h: 80 } }]

// Output: convert from the viewer to the tablet.
let area = inkAreaWithout(targets(), view.width, view.height)
link.setInk(area.map(r => rectToTablet("landscape", r, W, H)))

// Input: convert from the tablet to the viewer.
link.onPen(samples => {
  let { ink, taps } = pen.push(samples.map(s => penToViewer("landscape", s, W, H)))
  // ...
})
link.onTouch(samples => {
  let fingers = palm.touch(samples).map(s => touchToViewer("landscape", s, W, H))
  for (let id of touch.push(fingers)) console.log("pressed", id)
})
```

To send a landscape image, do these steps:

1. Convert the pixels with `grayZlib(rgba, width, height, "landscape")`.
2. Send them to `rectToTablet("landscape", rect, W, H)`.

### Test your app

`fakeServer` replaces the tablet in your tests. Give its `spawn` to
`createLink`.

```ts
import { createLink } from "remlink/link"
import { fakeServer } from "remlink/testing"

let tablet = fakeServer()
let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
link.connect()

let session = await tablet.waitForSession()
tablet.pen([{ x: 100, y: 200, touching: true }, { x: 100, y: 200 }]) // a tap
await session.until(frames => frames.some(f => f.type === "image")) // your app's answer
tablet.drop() // the link drops
await tablet.waitForSession(2) // the link connects again
```

See [`remlink/testing`](docs/api/testing.md#fakeserveroptions) for the options.

## SolidRT

For an app built with [SolidRT](https://solidrt.com), `remlink/solidrt` shows a
part of your component tree on the tablet. It also connects the pen and touch
input to your page. The app can also run on iOS and Android: it does not need an
`ssh` program, and it can install the server on the tablet.
[docs/solidrt.md](docs/solidrt.md) tells how to use it.

## API reference

Import each module by its own path. There is no `remlink` root module.

| Module | Purpose |
|---|---|
| [`remlink/link`](docs/api/link.md) | Connect to the tablet. |
| [`remlink/protocol`](docs/api/protocol.md) | Sample types, constants, gray conversion and frame codecs. |
| [`remlink/gray-zlib`](docs/api/gray-zlib.md) | Make image data. |
| [`remlink/pixels`](docs/api/pixels.md) | Fit a page to the size of the screen. |
| [`remlink/strokes`](docs/api/strokes.md) | Make lines from pen samples. |
| [`remlink/touch`](docs/api/touch.md) | Remove the hand from the touch input. |
| [`remlink/targets`](docs/api/targets.md) | Find taps on buttons. |
| [`remlink/rect`](docs/api/rect.md) | Calculate with rectangles. |
| [`remlink/orientation`](docs/api/orientation.md) | Convert between portrait and landscape. |
| [`remlink/testing`](docs/api/testing.md) | Test without a tablet. |
| [`remlink/solidrt`](docs/api/solidrt.md) | Use remlink in an app built with SolidRT. |

[docs/protocol.md](docs/protocol.md) describes the protocol between the computer
and the server.

## Server

### Deploy the server

```sh
sh node_modules/remlink/device/deploy.sh [host]
```

The script copies the server from the package to
`/home/root/remlink/<version>` on the tablet. Each version of remlink has a
folder of its own, and an app always uses the server of its own version. Thus run
the script again after each update of remlink, or let
[the link do it](#let-the-link-deploy-the-server).

Old versions stay on the tablet. Each one uses approximately 130 KB. To remove
one, delete its folder.

A SolidRT app can also
[install the server itself](docs/solidrt.md#install-the-server).

The script uses the first of these hosts that you set:

1. The `host` argument.
2. The `REMLINK_HOST` environment variable.
3. The USB address, `root@10.11.99.1`.

To use WiFi, add the tablet to `~/.ssh/config`. With `HostKeyAlias`, USB and
WiFi use the same host key:

```
Host my-tablet-wifi
  HostName <WiFi address of the tablet>
  User root
  HostKeyAlias 10.11.99.1
```

Then add the name to your hosts: `hosts: () => [USB_HOST, "my-tablet-wifi"]`.

### Let the link deploy the server

The link can run the script when the tablet does not have the server of this
version. Add this function to the options of `createLink` in the
[quick start](#quick-start), as `install`:

```ts
async function install(host: string, signal: AbortSignal) {
  let script = "node_modules/remlink/device/deploy.sh" // from the folder of your project
  let p = Bun.spawn(["sh", script, host], { stderr: "pipe", signal })
  let error = await new Response(p.stderr).text()
  if (await p.exited) throw new Error(error.trim() || "deploy.sh failed")
}
```

- The computer must have `sh`, `ssh` and `scp`.
- The status of the link is `installing` while the script runs. Then the link
  connects.
- If the script fails, the status is `error` with the code `"not-installed"`. The
  link does not run the script again before the next `connect()`.

### How a session works

The tablet's own UI is a program with the name `xochitl`. The launcher,
`run.sh`, freezes xochitl and starts the server. Before the server quits, it
draws the xochitl screen again. Then `run.sh` lets xochitl continue. The user
sees no loading screen and does not type the passcode. The comment at the top
of `device/run.sh` gives the details.

### The power button

The power button of the tablet ends the session, and the tablet's own UI comes
back. If the user presses the button again, the tablet goes to sleep.

The status of the link is then `idle`, with the `reason` `"power-button"`. The
link does not connect again until you call `connect()`:

```ts
link.onStatus(status => {
  if (status.state === "idle" && status.reason === "power-button") console.log("You ended the session on the tablet.")
})
```

### After a firmware update

1. Start a session and read the first lines of the server log.
2. If you see `captured xochitl's screen`, the screen restore works.
3. If you see `cannot restore xochitl's screen`, sessions still work. But
   xochitl restarts after each session, with the loading screen and the
   passcode.

If the server does not start after a firmware update, install a newer version of
remlink. Update each app that uses remlink.

The screen modes can also change. [DEVELOPMENT.md](DEVELOPMENT.md#check-the-screen-modes)
tells how to check them.

## Development

[DEVELOPMENT.md](DEVELOPMENT.md) tells how to build, test and release remlink
itself.

## License

[MIT](LICENSE)
