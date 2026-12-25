# remlink

Use a reMarkable 2 as a pen tablet and a second screen for your app.

- **Pen input:** position, pressure, tilt, hover and eraser.
- **Touch input:** each finger, with its pressure and contact size.
- **Images:** send gray images to the full screen or to a rectangle.
- **Local ink:** the tablet draws the pen strokes itself, so there is no lag.

remlink has two parts. A small server runs on the tablet. A TypeScript library
runs on your computer and connects to the server through SSH, by USB or WiFi.
During a session, the server replaces the tablet's own UI. After the session,
the tablet's own UI comes back.

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Guides](#guides): [images](#send-images), [ink](#control-the-ink),
  [touch](#read-touch-input), [buttons](#add-buttons),
  [landscape](#use-landscape-orientation), [tests](#test-your-app)
- [SolidRT](#solidrt)
- [API reference](#api-reference)
- [Server](#server): [deploy](#deploy-the-server), [build](#build-the-server),
  [environment variables](#environment-variables),
  [firmware updates](#after-a-firmware-update)
- [Development](#development)

## Requirements

- A reMarkable 2.
- SSH access to the tablet with a key. remlink cannot type a password.
- Bun, Deno, Node 22.18 or later, or a different runtime with the standard web
  APIs (`Uint8Array`, `CompressionStream`, web streams).

The package contains TypeScript sources and has no build step. Your runtime or
bundler must only remove the types.

## Quick start

1. Install the package:

   ```sh
   bun add github:antoinevanwel/remlink
   ```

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

For RGBA pixels, use [`grayZlib`](#remlinkgray-zlib). For video or animation,
use a fast [`WAVEFORM`](#remlinkprotocol).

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
- The link drops, or you call `disconnect()`, while a contact is down.
- The link drops, or you call `disconnect()`, while the pen is on or near the
  screen.

Thus each contact and each stroke has an end, also when the link drops.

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

See [`remlink/testing`](#remlinktesting) for the options.

## SolidRT

`remlink/solidrt` connects a SolidRT (`@solidrt/core`) app to the
tablet. It gives you these parts:

- A link with signals for its status.
- A mirror that shows a part of your component tree on the tablet.
- The pen strokes, for your own page.
- The pen and touch input, for a page with ink and buttons.
- Shader functions that make gray images on the GPU.

### Requirements for SolidRT

Your app must have `@solidrt/core` and `solid-js`. They are optional peer
dependencies of remlink. No other remlink module uses them.

### Show a page on the tablet

```tsx
import { onSettled } from "solid-js"
import { WAVEFORM } from "remlink/protocol"
import { createTabletLink, createTabletMirror, USB_HOST } from "remlink/solidrt"

function Home() {
  let tablet = createTabletLink({ hosts: () => [USB_HOST], installHint: "run `myapp tablet-setup`" })
  let mirror = createTabletMirror({ link: tablet, width: 1404, height: 1872, waveform: WAVEFORM.MONO })

  onSettled(() => tablet.connect())

  return (
    <view flex={1}>
      <mirror.Capture>
        <Page />
      </mirror.Capture>
      <text>{tablet.status().state}</text>
    </view>
  )
}
```

The screen is blank after each connection. The mirror then sends the full page
itself. When the page changes, call `mirror.requestPush(rect)` with the area
that changed.

`Capture` has these rules:

- Mount it one time only.
- Put it below a parent with layout, such as `<view>`. Do not put it in a `d-*`
  element.
- It is not visible in the window. To show the page there also, render the page
  a second time.

### Use the pen and touch input

`createTabletInput` connects the input to a page with ink and buttons. The pen
draws on the page or taps a button. A finger taps a button. The hand that holds
the pen does nothing.

The server draws the ink on the tablet. Your page must contain the same
strokes. If not, the next push removes them from the tablet.

```tsx
let input = createTabletInput({
  link: tablet,
  width: 1404,
  height: 1872,
  targets: [{ id: "clear", rect: { x: 1200, y: 40, w: 160, h: 80 } }],
  onTap: id => {
    if (id === "clear") mirror.requestPush(input.clear())
  },
})

// For the tablet:
<mirror.Capture>
  <d-rect color="#fff" />
  <Strokes chunks={input.finished()} />
  <Buttons />
</mirror.Capture>

// For the window, also with the current stroke and the pen position:
<Strokes chunks={input.finished()} live={input.live()} hover={input.hover()} />
```

- Do not push after each stroke. The tablet shows the strokes already.
- Do not give `live` to the `Strokes` in the capture. The server draws the
  current stroke.
- Do not push an area while a stroke is in progress there. Wait until
  `input.live()` is `null`. If not, the push removes a part of the stroke.
- Put the buttons after `Strokes`. Then a stroke that crosses a button stays
  below it.
- The eraser is white ink. It covers all that you draw before `Strokes`, for
  example the lines of ruled paper.
- For a landscape page, give the same `orientation` to the mirror and to
  `createTabletInput`. When the page turns, the strokes that you have do not
  turn.

For a page without buttons, or with its own routing, use
[`createTabletInk`](#createtabletink) instead. Give it the ink samples
yourself. For a landscape page, first convert them with `penToViewer`.

### Send your own shader

Use a shader for content that is not a component, such as a video frame. Write
a function `float grayAt(ivec2 p)`. It returns the gray at pixel `p` of the
tablet, from 0 (black) to 1 (white).

```ts
import { createShaderTexture, glsl } from "@solidrt/core/gpu"
import { WAVEFORM } from "remlink/protocol"
import { grayParams, grayShader, graySize, sendGrayTexture } from "remlink/solidrt"

const FRAME = glsl`
uniform sampler2D uVideo;
uniform vec2 uSize;
float grayAt(ivec2 p) {
  vec2 uv = (vec2(p) - uGrayOrigin + 0.5) / uSize; // the position in the rect
  return dot(texture(uVideo, uv).rgb, vec3(0.299, 0.587, 0.114));
}
`
let rect = { x: 0, y: 400, w: 1404, h: 1052 }
let size = graySize(rect)
let params = { ...grayParams(rect), uSize: [rect.w, rect.h] }

// For the tablet:
let packed = createShaderTexture(grayShader(FRAME), size.width, size.height, params, { textures: { uVideo: video }, filter: "nearest" })
let drawn = await sendGrayTexture(tablet, packed, rect, WAVEFORM.ANIMATION)

// For a preview in the window:
let preview = createShaderTexture(grayShader(FRAME, "plain"), rect.w, rect.h, params, { textures: { uVideo: video } })
```

When the rectangle changes, set the size and the params of the texture again.
A width that is a multiple of 4 is faster, because remlink does not have to
copy the rows.

### Test a SolidRT app

Give `fakeServer().spawn` to `createTabletLink`. In `sol test`, the time of the
samples follows `app.advance(ms)`.

## API reference

Import each module by its own path. There is no `remlink` root module. The
types and comments in `src/` give more details.

| Module | Purpose |
|---|---|
| [`remlink/link`](#remlinklink) | Connect to the tablet. |
| [`remlink/protocol`](#remlinkprotocol) | Sample types, constants, gray conversion and frame codecs. |
| [`remlink/gray-zlib`](#remlinkgray-zlib) | Make image data. |
| [`remlink/pixels`](#remlinkpixels) | Fit a page to the size of the screen. |
| [`remlink/strokes`](#remlinkstrokes) | Make lines from pen samples. |
| [`remlink/touch`](#remlinktouch) | Remove the hand from the touch input. |
| [`remlink/targets`](#remlinktargets) | Find taps on buttons. |
| [`remlink/rect`](#remlinkrect) | Calculate with rectangles. |
| [`remlink/orientation`](#remlinkorientation) | Convert between portrait and landscape. |
| [`remlink/testing`](#remlinktesting) | Test without a tablet. |
| [`remlink/solidrt`](#remlinksolidrt) | Use remlink in a SolidRT app. |

### `remlink/link`

#### `createLink(options)`

```ts
function createLink(options: LinkOptions): Link
```

Makes a link. The link does not connect until you call `connect()`.

| Option | Type | Default | Description |
|---|---|---|---|
| `hosts` | `() => string[]` | required | The SSH destinations. The link tries them in order at each connection. |
| `spawn` | `(target: SpawnTarget) => ServerProcess` | required | Starts `ssh` with `target.sshArgs`. Returns the process with web streams. |
| `installHint` | `string` | none | Tells your user how to install the server. The link adds it to the error when the tablet has no server. |
| `log` | `(line: string) => void` | `console.log` | Gets the log lines of the server. |
| `remoteCommand` | `string` | `REMOTE_RUN` | The path of the launcher on the tablet. |

`SpawnTarget` also has `host` and `command`, for a `spawn` that does not use
`ssh`.

#### `Link`

| Method | Returns | Description |
|---|---|---|
| `connect()` | `void` | Connects. If the link drops, it connects again until you stop it. |
| `disconnect()` | `void` | Tells the server to quit. The tablet's own UI comes back. |
| `dispose()` | `void` | Stops the SSH process immediately. Use it for teardown. |
| `status()` | `LinkStatus` | The current status. |
| `isConnected()` | `boolean` | `true` when the state is `"connected"`. |
| `onStatus(fn)` | `() => void` | Calls `fn` with each new `LinkStatus`. |
| `onHello(fn)` | `() => void` | Calls `fn` with a `Hello` after each connection. |
| `onPen(fn)` | `() => void` | Calls `fn` with each batch of `PenSample`. |
| `onTouch(fn)` | `() => void` | Calls `fn` with each batch of `TouchSample`. |
| `setInk(area)` | `void` | Sets where the server draws ink: `true`, `false` or `Rect[]`. |
| `sendImage(rect, data, encoding, waveform?)` | `Promise<boolean>` | Sends an image to a rectangle. `true`: the image is drawn. |
| `sendPage(zlibGray, width, height, waveform?)` | `Promise<boolean>` | Sends an image to the full screen. `true`: the image is drawn. |
| `clear(waveform?)` | `Promise<boolean>` | Makes the screen white. `true`: the command is sent. |

Each `on...` method returns a function that removes the listener.

#### `LinkStatus`

| `state` | Other fields |
|---|---|
| `"idle"` | none |
| `"connecting"` | `host` |
| `"connected"` | `host`, `hello` |
| `"error"` | `message`. The link tries again after 3 s. |

#### Constants

| Name | Value |
|---|---|
| `USB_HOST` | `"root@10.11.99.1"`, the USB address of each reMarkable |
| `REMOTE_RUN` | `"/home/root/remlink/run.sh"` |

### `remlink/protocol`

#### `PenSample`

| Field | Type | Description |
|---|---|---|
| `t` | `number` | Time in ms from the start of the server. |
| `x`, `y` | `number` | Position in screen pixels, with fractions. |
| `pressure` | `number` | 0 to 1. |
| `tiltX`, `tiltY` | `number` | -9000 to 9000. |
| `distance` | `number` | Hover distance, 0 to 255. |
| `touching` | `boolean` | The pen is on the screen. |
| `inRange` | `boolean` | The pen is on or near the screen. |
| `eraser` | `boolean` | The eraser end is in use. |
| `sideButton` | `boolean` | The side button is pressed. |
| `cancelled` | `true`, optional | The stroke ended without a lift. See [cancelled samples](#cancelled-samples). |

#### `TouchSample`

| Field | Type | Description |
|---|---|---|
| `t` | `number` | Time in ms, on the same clock as `PenSample`. |
| `id` | `number` | Identifies the contact while it is down. |
| `x`, `y` | `number` | Position in screen pixels, with fractions. |
| `pressure` | `number` | 0 to 1. |
| `size` | `number` | The longer axis of the contact, 0 to 255, in units of the touchscreen. |
| `touching` | `boolean` | `false` in the last sample of a contact. |
| `cancelled` | `true`, optional | The contact ended without a lift. See [cancelled samples](#cancelled-samples). |

#### `Hello`

| Field | Type | Description |
|---|---|---|
| `width`, `height` | `number` | The size of the screen in pixels. |
| `proto` | `number` | The protocol version of the server. |
| `firmware` | `string` | The firmware version of the tablet. |
| `server` | `string` | The version of the server. |

An old server does not have all functions. Touch input needs `proto` 2 or
later. Ink rectangles need `proto` 3 or later. An older server draws ink on the
full screen instead.

#### Constants

| Name | Description |
|---|---|
| `WAVEFORM.AUTO` | Refreshes in grays. This is the default. |
| `WAVEFORM.ANIMATION`, `.MONO`, `.PEN` | Refresh fast, in black and white only. About 1 s after the last image, the area goes back to grays. |
| `ENCODING.RAW` | The image data is not compressed. |
| `ENCODING.ZLIB` | The image data is zlib-compressed. |

#### Gray functions

| Function | Description |
|---|---|
| `rgbaToGray(rgba, width, height)` | Converts premultiplied RGBA to gray, on white. |
| `cropGray(gray, width, rect)` | Gets the bytes of `rect` from an image that is `width` pixels wide. |
| `rotateGrayCounterClockwise(gray, width, height)` | Turns a landscape image to the tablet's portrait pixels. |

#### Frame codecs

Most apps do not use these functions, because `createLink` uses them for you.
[docs/protocol.md](docs/protocol.md) describes the frames.

| Side | Encode | Decode |
|---|---|---|
| Computer | `encodeImage`, `encodeClear`, `encodeSetInk`, `encodeBye`, `encodePing` | `FrameDecoder` |
| Server (for tests) | `encodeHello`, `encodePen`, `encodeTouch`, `encodeAck` | `HostFrameDecoder` |

### `remlink/gray-zlib`

| Function | Returns | Description |
|---|---|---|
| `grayZlib(rgba, width, height, orientation?)` | `Promise<Uint8Array>` | Converts premultiplied RGBA to compressed gray. For `"landscape"`, it also turns the image to portrait. |
| `deflate(data)` | `Promise<Uint8Array>` | Compresses gray data. |

Use the result with `sendPage`, or with `sendImage` and `ENCODING.ZLIB`. The
conversion of a full page can take some hundred ms. If your app has a UI,
convert in a worker.

### `remlink/pixels`

| Function | Returns | Description |
|---|---|---|
| `fitPixels(img, width, height)` | `Pixels` | Crops the image, or adds white, to get the given size. |

`Pixels` is `{ width, height, data }`, with premultiplied RGBA data.

### `remlink/strokes`

| Name | Description |
|---|---|
| `new StrokeBuilder()` | Makes lines from pen samples, with the same width as the server's ink. |
| `.push(samples)` | Returns a `PenUpdate`. |
| `.reset()` | Forgets the current stroke. |
| `inkBox(x, y)` | Returns the area that the ink can change around a sample. |
| `inkWidth(pressure)` | Returns the ink width in pixels, 2 to 6. |
| `MAX_INK_REACH` | The maximum distance from a stroke to its ink: 12 pixels. |
| `ERASER_WIDTH` | The width of the eraser: 24 pixels. |

`PenUpdate` has these fields:

| Field | Type | Description |
|---|---|---|
| `finished` | `Chunk[]` | The lines that this batch completed. |
| `live` | `Chunk \| null` | The line in progress. |
| `hover` | `Hover \| null` | The position of the pen when it is near the screen. |

A `Chunk` is `{ points, width, eraser }`. `points` is a flat list:
`[x0, y0, x1, y1, ...]`. One stroke can have many chunks, because the width
changes with the pressure.

### `remlink/touch`

| Name | Description |
|---|---|
| `new PalmFilter(palmMs?)` | Makes a filter. `palmMs` is the time after the pen goes away in which a new contact is the hand. The default is 500. |
| `.pen(samples)` | Takes pen samples. Returns a cancelled `TouchSample` for each contact that is the hand. |
| `.touch(samples)` | Takes touch samples. Returns the samples of the fingers. |
| `.reset()` | Forgets all contacts and the pen. |

### `remlink/targets`

A `Target` is `{ id, rect }`.

| Name | Description |
|---|---|
| `new PenRouter(targets)` | Makes a router for the pen. `targets` is a function that returns `Target[]`. |
| `.push(samples)` | Returns `{ ink, taps, cancelled }`. |
| `new TouchRouter(targets)` | Makes a router for fingers. Give it only samples from `PalmFilter`. |
| `.push(samples)` | Returns the `id` of each target with a tap. |
| `.reset()` | Forgets the current input. Both routers have it. |
| `inkAreaWithout(targets, width, height, margin?)` | Returns the screen without the targets, for `setInk`. The default margin is 1 pixel. |
| `hitTarget(targets, x, y)` | Returns the `id` of the first target at a point, or `null`. |

`PenRouter.push` returns these fields:

| Field | Type | Description |
|---|---|---|
| `ink` | `PenSample[]` | The ink and hover samples, for `StrokeBuilder`. |
| `taps` | `Id[]` | The targets with a tap, in order. |
| `cancelled` | `number` | The number of strokes that started on a target but were not taps. |

The eraser does not tap. A stroke of the eraser that starts on a target has no
effect.

### `remlink/rect`

A `Rect` is `{ x, y, w, h }`, in screen pixels.

| Function | Returns | Description |
|---|---|---|
| `inRect(r, x, y)` | `boolean` | Is the point in `r`? |
| `within(r, outer)` | `boolean` | Is `r` fully in `outer`? |
| `union(a, b)` | `Rect \| null` | The smallest rectangle around both. `null` is an empty area. |
| `grow(r, by)` | `Rect` | `r`, larger by `by` pixels on each side. |
| `clip(r, width, height)` | `Rect \| null` | The part of `r` on the screen, in whole pixels. |
| `subtract(r, holes)` | `Rect[]` | `r` without the holes. |

### `remlink/orientation`

`Orientation` is `"portrait"` or `"landscape"`. In all functions, `width` and
`height` are the portrait size of the tablet.

| Function | Description |
|---|---|
| `viewerSize(o, width, height)` | Returns the size of the screen for the viewer. |
| `penToViewer(o, sample, width, height)` | Converts a pen sample, with its tilt. |
| `touchToViewer(o, sample, width, height)` | Converts a touch sample. |
| `rectToViewer(o, r, width, height)` | Converts a rectangle to the viewer's pixels. |
| `rectToTablet(o, r, width, height)` | Converts a rectangle to the tablet's pixels. |
| `toViewer(o, x, y, width, height)` | Converts a position to the viewer's pixels. |
| `toTablet(o, x, y, width, height)` | Converts a position to the tablet's pixels. |

A position is a point, not the index of a pixel. `(0, 0)` is the corner of the
screen.

### `remlink/testing`

#### `fakeServer(options?)`

| Option | Type | Default | Description |
|---|---|---|---|
| `hello` | `Partial<Hello>` | 1404 x 1872, current `proto` | The fields of the HELLO frame. |
| `greet` | `boolean` | `true` | Sends HELLO at the start of a session. |
| `ackImages` | `boolean` | `true` | Acknowledges each image. |
| `exitOnBye` | `boolean` | `true` | Ends the session when the link disconnects. |
| `reachable` | `(host: string) => boolean` | all hosts | Tells if a host answers. |
| `installed` | `boolean` | `true` | Set to `false` for a tablet without the server. |
| `clock` | `() => number` | `Date.now` | The clock for the time of the samples. |

#### `FakeServer`

| Member | Description |
|---|---|
| `spawn` | Give this to `createLink`. |
| `sessions` | All sessions, one for each connection attempt. |
| `session` | The newest session, if it runs. |
| `waitForSession(n?)` | Waits for session number `n`. The default is 1. |
| `pen(samples)`, `touch(samples)` | Send samples to your app. You can omit fields. |
| `drop()` | Drops the link. |

#### `FakeSession`

| Member | Description |
|---|---|
| `received` | All decoded frames from your app. |
| `target` | The `SpawnTarget` of the session. |
| `ended`, `error` | Tell if the session ended, and if your app sent incorrect data. |
| `until(predicate)` | Waits until `predicate(received)` is true. |
| `waitForFrames(n)` | Waits until your app has sent `n` frames. |
| `hello(fields?)`, `ack(seq)` | Send HELLO or ACK, when the automatic answer is off. |
| `pen(samples)`, `touch(samples)` | Send samples to your app. |
| `send(bytes)`, `log(text)` | Write to the stdout or stderr of the session. |
| `exit(code?)` | Ends the session. The default code is 255, a lost connection. |

### `remlink/solidrt`

Call the `create...` functions in a component body. They stop when the
component unmounts. This module also exports `USB_HOST` and the types of
`remlink/link`.

#### `createTabletLink(options)`

Takes the options of [`createLink`](#createlinkoptions). Here `spawn` is
optional, and its default is `spawnSsh`. Returns a `Link` with these changes:

| Member | Description |
|---|---|
| `status()` | A signal with the `LinkStatus`. |
| `isConnected()` | Reads the `status` signal. |
| `hellos()` | A signal with the number of connections. The mirror uses it to send the page again. |

#### `createTabletMirror(options)`

| Option | Type | Default | Description |
|---|---|---|---|
| `link` | `TabletLink` or `Link` | required | The link to the tablet. |
| `width`, `height` | `number` | required | The portrait size of the tablet. |
| `orientation` | `Orientation`, or a function | `"portrait"` | The orientation of the page. |
| `region` | `Rect`, or a function | full screen | The part of the screen that the mirror uses, in the viewer's pixels. |
| `waveform` | `Waveform` | `WAVEFORM.AUTO` | Use `WAVEFORM.MONO` for a page that is only black and white. |
| `pushOnHello` | `boolean` | `true` | Sends `"all"` after each connection. Set it to `false` if your app must draw something else first. |

| Member | Description |
|---|---|
| `Capture` | The component that contains the page. Areas without content are white. |
| `requestPush(area)` | Sends a rectangle in the viewer's pixels, or `"all"`. `null` does nothing. |
| `idle()` | Waits until no push is in progress. |

- The mirror sends one push at a time. It merges the requests that come during
  a push.
- If the link drops, the mirror keeps the area for the next push.
- `pushOnHello` needs a link with `hellos()`, such as a `TabletLink`. With a
  plain `Link`, call `requestPush("all")` after each connection.
- The mirror does not send pixels outside its `region`. Your app can draw
  there. To draw after the mirror, first wait for `idle()`.
- When `orientation` or `region` changes, the mirror drops its open requests.
  Call `requestPush("all")` again.

#### `createTabletInput(options)`

| Option | Type | Default | Description |
|---|---|---|---|
| `link` | `TabletLink` or `Link` | required | The link to the tablet. |
| `width`, `height` | `number` | required | The portrait size of the tablet. |
| `orientation` | `Orientation`, or a function | `"portrait"` | The orientation of the page. |
| `targets` | `Target[]`, or a function | required | The buttons, in the viewer's pixels. |
| `slop` | `number` | 24 | The distance around a target at which a finger still taps it. The pen has no slop. |
| `onTap` | `(id) => void` | required | Gets the `id` of each target with a tap. |

| Member | Description |
|---|---|
| `clear()` | Removes all strokes. Returns the area to push, or `null`. |
| `finished()`, `live()`, `hover()` | The signals of [`createTabletInk`](#createtabletink). |

- The function calls `setInk` for you, also when the targets or the orientation
  change. The server does not draw ink on the targets.
- When the component unmounts, the link keeps the last ink area.

#### `createTabletInk()`

| Member | Description |
|---|---|
| `push(samples)` | Adds the samples that are ink. |
| `clear()` | Removes all strokes. Returns the area to push, or `null`. |
| `finished()` | A signal with the completed chunks. |
| `live()` | A signal with the chunk in progress, or `null`. |
| `hover()` | A signal with the hover position, or `null`. |

#### `<Strokes chunks live? hover? />`

Draws the chunks in the same style as the server. If your app has its own store
for strokes, you can use this component without `createTabletInk`.

#### Gray shaders

| Function | Description |
|---|---|
| `grayShader(source, layout?)` | Adds a `main()` to your `grayAt` function. The layout is `"packed"` (the default, for the tablet) or `"plain"` (for a preview). |
| `graySize(rect, layout?)` | Returns the size of the texture for `rect`. |
| `grayParams(rect)` | Returns the params that the shader needs for `rect`. It sets `uGrayOrigin`. |
| `sendGrayTexture(link, texture, rect, waveform?)` | Sends a packed texture. Resolves to the same values as `sendImage`. |

A packed texture has four gray pixels in each texel. Its data is thus the image
data, and JavaScript does not have to convert the pixels.

## Server

### Deploy the server

In an app that uses remlink:

```sh
sh node_modules/remlink/device/deploy.sh [host]
```

In a clone of this repository:

```sh
bun run device:deploy [host]
```

The script downloads the server for the version of the package from GitHub
Releases. It copies the server to `/home/root/remlink` on the tablet.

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

### Try the server

In a clone of this repository, start the test client:

```sh
bun run device:client [host] [--demo SECONDS] [--env NAME=VALUE ...]
```

The client prints each stroke and each touch. Type a key, then press Enter:

| Key | Action |
|---|---|
| `p` | Show a test pattern. |
| `r` | Show a rectangle. |
| `c` | Clear the screen. |
| `i` | Turn the ink on or off. |
| `a` | Draw ink only in a box. |
| `q` | Quit. |

### Build the server

You need the reMarkable SDK only if you change the server. The SDK uses 1.4 GB.

```sh
bun run device:sdk                  # install the SDK in device/sdk/ (one time)
bun run device:build                # build the server
bun run device:deploy-build [host]  # deploy your build
```

- `device/sdk.sh` installs the SDK for firmware 3.29.1.0. The server also runs
  on 3.29.2.1. For other firmware, read the comment at the top of the script.
- To use an SDK in a different directory, set `REMARKABLE_SDK`.
- To deploy a different binary, set `REMLINK_SERVER` to its path.
- The SDK contains its own absolute path. If you move the project, delete
  `device/sdk/` and `device/build/`. Then install the SDK again.

### Environment variables

The server reads these variables. To set them, use the `--env` option of the
test client.

| Variable | Default | Description |
|---|---|---|
| `REMLINK_PEN_STRATEGY` | `item` | How the ink uses the fast pen mode of the screen: `item`, `global` or `off`. With `off`, all images also refresh in grays. |
| `REMLINK_NO_PEN_MODE` | not set | If set, the same as `REMLINK_PEN_STRATEGY=off`. |
| `REMLINK_PEN_DEVICE` | `/dev/input/event1` | The input device of the pen. |
| `REMLINK_PEN_MAP` | `v,1-u` | The pen axes for screen x and y. Use two of `u`, `v`, `1-u`, `1-v`. |
| `REMLINK_TOUCH_DEVICE` | `/dev/input/event2` | The input device of the touchscreen. If it does not exist, there is no touch input. |
| `REMLINK_TOUCH_MAP` | `u,1-v` | The touch axes for screen x and y. |
| `REMLINK_GRAB_DEVICES` | `/dev/input/event0` | Other devices to block during the session. The default is the power key. |

`run.sh` sets `REMLINK_FROZEN_XOCHITL` and `REMLINK_RESTORED_MARKER`. Do not set
them yourself.

### How a session works

The tablet's own UI is a program with the name `xochitl`. The launcher,
`run.sh`, freezes xochitl and starts the server. Before the server quits, it
draws the xochitl screen again. Then `run.sh` lets xochitl continue. The user
sees no loading screen and does not type the passcode. The comment at the top
of `device/run.sh` gives the details.

### After a firmware update

1. Start a session and read the first lines of the server log.
2. If you see `captured xochitl's screen`, the screen restore works.
3. If you see `cannot restore xochitl's screen`, sessions still work. But
   xochitl restarts after each session, with the loading screen and the
   passcode.
4. Run the probe, to make sure that the screen modes did not change:

   ```sh
   . device/sdk/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi
   cmake -S device/probe -B device/probe/build && cmake --build device/probe/build
   scp device/probe/build/epaper_probe <host>:/tmp/ && ssh <host> /tmp/epaper_probe
   ```

The probe prints the screen modes of the reMarkable e-paper library
(`libqsgepaper.so`). Compare them with the values in `device/src/EpaperMode.h`
and `device/src/EpaperMode.cpp`.

## Development

| Path | Contents |
|---|---|
| `src/` | The TypeScript library, one file for each module. |
| `src/solidrt/` | The `remlink/solidrt` module. |
| `test/` | Tests for `bun test`. |
| `tests/` | Tests for `sol test`, for the SolidRT module. |
| `device/` | The server (C++17 and Qt 6) and its scripts. |
| `device/tools/client.ts` | The test client. |
| `device/probe/` | The probe for the screen modes. |
| `docs/protocol.md` | The protocol between the computer and the server. |

```sh
bun test                # test the library
bun run check           # check the types of the library
bun run test:solidrt    # test the SolidRT module, on the GPU
bun run check:solidrt   # check the types of the SolidRT module
```

- If you change the protocol, change `docs/protocol.md`, `src/protocol.ts` and
  `device/src/protocol.h` together.
- Use only TypeScript that a runtime can strip. Do not use enums, namespaces or
  parameter properties. `bun run check` finds them.
- The root `tsconfig.json` does not include `src/solidrt/` and `tests/`.
  `tests/tsconfig.json` includes them.

### Try a change in your app

1. Make a package in this repository:

   ```sh
   bun pm pack
   ```

2. Install the package in your app. Use a relative path, because `bun add`
   writes the path to `package.json`:

   ```sh
   bun add ../remlink/remlink-<version>.tgz
   ```

3. After each change, make the package again. Then run `bun install --force` in
   your app.

Do not use `file:` or `link:`. They also install the `node_modules` of this
repository, and your app then has two copies of Solid.

The package downloads the server of the last release. If you change the server,
[build and deploy it](#build-the-server) from this repository.

### Release

A `vX.Y.Z` tag starts a GitHub workflow. The workflow builds the server and
publishes it as a GitHub Release.
