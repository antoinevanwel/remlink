# Use remlink with SolidRT

`remlink/solidrt` connects an app built with [SolidRT](https://solidrt.com) to the
tablet. It gives you these parts:

- A link with signals for its status.
- A connection without an `ssh` program, for iOS and Android.
- A function that installs the server on the tablet, without a computer.
- A mirror that shows a part of your component tree on the tablet.
- The pen strokes, for your own page.
- The pen and touch input, for a page with ink and buttons.
- A function that makes an image of a part of your component tree.
- Functions that send an image or a video frame.
- For special effects, functions for your own shader.

To install remlink and the server, first do steps 1 to 3 of the
[quick start](../README.md#quick-start). Your app can also
[install the server itself](#install-the-server). The [API reference](api/solidrt.md)
describes all functions and options.

## Contents

- [Requirements](#requirements)
- [Show a page on the tablet](#show-a-page-on-the-tablet)
- [Connect without the ssh program](#connect-without-the-ssh-program)
- [Set up a new tablet](#set-up-a-new-tablet)
- [Install the server](#install-the-server)
- [Use the pen and touch input](#use-the-pen-and-touch-input)
- [Get the page as an image](#get-the-page-as-an-image)
- [Send an image or a video frame](#send-an-image-or-a-video-frame)
- [Test a SolidRT app](#test-a-solidrt-app)
- [Advanced: your own shader](#advanced-your-own-shader)

## Requirements

Your app must have `@solidrt/core` 0.0.99 or later, and `solid-js`. They are
optional peer dependencies of remlink. No other remlink module uses them.

The source of SolidRT is on [GitHub](https://github.com/wellawaretech/solidrt).

## Show a page on the tablet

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
that changed. If two parts of the page change, call it for each part. The mirror
then does not send the part of the page between them.

To know if the tablet has drawn the page, wait for `mirror.idle()`. It resolves
to `true` when the tablet has drawn all that you asked for, and to `false` when
an area still waits. To show errors to the user, use the option `onError`.

`Capture` has these rules:

- Mount it one time only.
- Put it below a parent with layout, such as `<view>`. Do not put it in a `d-*`
  element.
- It is not visible in the window. To show the page there also, render the page
  a second time.

The power button of the tablet ends the session, and the tablet's own UI comes
back. The status is then `idle`, with the `reason` `"power-button"`. The link does
not connect again until you call `connect()`. Thus, give your user a button for
it.

## Connect without the ssh program

By default, the link starts the `ssh` program of the computer. iOS does not let
an app start a program, and Android has no `ssh`. For these platforms, use
`spawnSsh`. It connects with `flux:ssh`, the SSH client of the SolidRT runtime.
The user then also needs no terminal and no key.

`spawnSsh` needs a [pairing](#set-up-a-new-tablet). This example reads it from a
file:

```ts
import { file } from "flux:fs"
import { createTabletLink, spawnSsh, loginOptions, USB_HOST } from "remlink/solidrt"

let ssh = async () => loginOptions(await file("tablet.json").json())
let tablet = createTabletLink({ hosts: () => [USB_HOST], spawn: spawnSsh(ssh) })
```

- The link calls `ssh` at each connection. Do not wait for the user in it.
- `~/.ssh/config` has no effect. A host is `user@address` or `address`.
- To use a key that you have already, write the
  [`SshOptions`](api/solidrt.md#sshoptions) yourself.

If you write your own `spawn` with `flux:ssh`, do not call `kill()` of the
child. It kills the launcher on the tablet, and the tablet's own UI does not
come back. Call `close()` of the child or of the session.

## Set up a new tablet

These functions set up a tablet from the app. The user needs only the USB cable
and the password of the tablet. After that, the link can
[install the server](#install-the-server).

| Function | Description |
|---|---|
| [`pairTablet`](api/solidrt.md#pairtablet) | Logs in with the password, and adds a key of the app to the tablet. |
| [`loginOptions`](api/solidrt.md#loginoptions) | Gives the options for the other functions. |
| [`findWifi`](api/solidrt.md#findwifi) | Finds the WiFi address of the tablet, and logs in there as a test. |

[`examples/setup.tsx`](../examples/setup.tsx) is a complete app with a setup
screen. Copy it, and change the texts and the style. These are the steps:

```ts
import { file } from "flux:fs"
import { findWifi, loginOptions, pairTablet } from "remlink/solidrt"

async function setUp(password: string) {
  let pairing = await pairTablet({ password, comment: "my app" })
  await file("tablet.json").write(JSON.stringify(pairing), { private: true, atomic: true })

  let wifi = await findWifi(loginOptions(pairing), { turnOn: true })
  return wifi.address // null: use only USB. `wifi.reason` tells why.
}
```

> [!IMPORTANT]
> The pairing contains a private key. The key gives full access to the tablet.
> Store the pairing with `private: true`, and do not send it to other devices.

- The user finds the password in the settings of the tablet. The app does not
  need it again.
- By USB, `pairTablet` does not ask the user to check the key of the tablet. Tell
  the user to connect the cable first. Without the cable, a different device on
  the network can have the address, and it then gets the password.
- For a different host, you must give the option `hostKey`.
- To pair again, give the old pairing as the option `pairing`. The tablet then
  gets no second key.

### Use WiFi

Put the WiFi address before the USB address: `hosts: () => [wifiHost, USB_HOST]`.

The router can give the tablet a different address later. The link then connects
by USB, if the cable is connected. Read the address again at that time:

```ts
import { findWifi, loginOptions, USB_HOST, type Pairing } from "remlink/solidrt"

function followAddress(pairing: Pairing, store: (address: string) => void) {
  tablet.onStatus(async status => {
    if (status.state !== "connected" || status.host !== USB_HOST) return
    let wifi = await findWifi(loginOptions(pairing)).catch(() => null)
    if (wifi?.address) store(wifi.address)
  })
}
```

### Show the errors

The errors have a `code`, so that your app can use its own words:

| Error | Code | Meaning |
|---|---|---|
| `SshError` | `auth` | The password is not correct, or the tablet does not have the key of the app. |
| `SshError` | `unreachable`, `timeout` | The tablet does not answer. |
| `SshError` | `host-key` | This is not the tablet of the pairing. |
| `SshError` | `disconnected` | The connection stopped. |
| `SetupError` | `pair` | The tablet did not take the key. |
| `SetupError` | `copy` | The tablet did not take the files of the server. Only `installServer` gives this error. |

Import `SshError` from `flux:ssh`, and `SetupError` from `remlink/solidrt`.

## Install the server

The server is a part of your app. Give the link the option `install`. The link
then installs the server when the tablet does not have it:

```ts
import { createTabletLink, installServer, spawnSsh, USB_HOST, type SshOptionsFor } from "remlink/solidrt"

function connectTo(ssh: SshOptionsFor) {
  let tablet = createTabletLink({
    hosts: () => [USB_HOST],
    spawn: spawnSsh(ssh),
    install: (host, signal) => installServer(host, ssh, { signal }),
  })
  tablet.connect()
  return tablet
}
```

This occurs at the first connection, and after an update of your app to a new
version of remlink. It takes a short time and does not need the internet. The
status of the link is then `installing`.

- Each version of remlink has a folder of its own on the tablet. Your app always
  uses the server that it was built with. It does not change the server of a
  different app.
- If the installation fails, the status is `error` with the code
  `"not-installed"`. The link does not try the installation again before the next
  `connect()`.
- Without the option `install`, the link gives the same code. Your app can then
  ask the user, call `installServer`, and wait for the link to try again.
- Old versions stay on the tablet. Each one uses approximately 130 KB.

## Use the pen and touch input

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
  targets: [
    { id: "undo", rect: { x: 1000, y: 40, w: 160, h: 80 } },
    { id: "clear", rect: { x: 1200, y: 40, w: 160, h: 80 } },
  ],
  onTap: id => {
    if (id === "undo") mirror.requestPush(input.undo())
    if (id === "clear") mirror.requestPush(input.clear())
  },
})
let mirror = createTabletMirror({ link: tablet, width: 1404, height: 1872, ink: input })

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
- Give the input to the mirror with the option `ink`. If you do not, a push can
  remove a part of a stroke in progress. With the option, an area where a stroke
  is in progress waits until the pen lifts.
- `undo()` removes the last stroke, and `redo()` puts it back. The signals
  `canUndo` and `canRedo` tell if there is a stroke to undo or redo. You cannot
  undo `clear()`.
- Put the buttons after `Strokes`. Then a stroke that crosses a button stays
  below it.
- The eraser is white ink. It covers all that you draw before `Strokes`, for
  example the lines of ruled paper.
- For a landscape page, give the same `orientation` to the mirror and to
  `createTabletInput`. When the page turns, the strokes that you have do not
  turn.

By default, the pen makes ink on the full page. For a page with a box to write
in, give the box to `inkArea`:

```ts
let input = createTabletInput({
  link: tablet,
  width: 1404,
  height: 1872,
  targets: [{ id: "send", rect: { x: 1200, y: 1700, w: 160, h: 80 } }],
  inkArea: [{ x: 40, y: 1200, w: 1324, h: 460 }],
  onTap: id => console.log(id),
})
```

A stroke that starts outside the box is not ink. If a stroke starts in the box
and leaves it, the server cuts the ink at the edge of the box, but `Strokes`
does not. Thus, draw the page around the box after `Strokes`, so that it covers
the ink there.

If a page has more than one box, you can clear one of them. Give the box to
`clear()`:

```ts
mirror.requestPush(input.clear({ x: 40, y: 1200, w: 1324, h: 460 }))
```

- This removes the strokes that start in the box, also their parts outside it.
  Thus, the area that `clear()` returns can be larger than the box.
- The other strokes stay, and you can still undo and redo them.
- The same rule applies to the eraser. If a stroke of the eraser starts in the
  box and goes into a different box, the ink that it erased there comes back.

If your page moves the ink, for example when it scrolls, the place where a stroke
started does not show where the stroke is now. Then give a function to `clear()`.
It gets the chunks of one stroke, and returns `true` to remove the stroke:

```ts
import type { Chunk } from "remlink/strokes"

// The ink of each note. Your app fills it from `input.finished()`.
let noteOf = new WeakMap<Chunk, string>()

mirror.requestPush(input.clear(chunks => chunks.some(chunk => noteOf.get(chunk) === "note-1")))
```

- The chunks are the same objects as in `finished()`. Thus, you can use them as
  keys.
- The function also gets the strokes that `undo()` removed. They are not in
  `finished()`. Keep your data about them, or `redo()` can bring them back after
  the clear.
- For the stroke in progress, the last chunk is the chunk in progress. It is not
  in `finished()`. Thus, your app usually has no data about it.

For a page without buttons, or with its own routing, use
[`createTabletInk`](api/solidrt.md#createtabletink) instead. Give it the ink samples
yourself. For a landscape page, first convert them with `penToViewer`.

## Get the page as an image

`createPageCapture` makes an image of a part of your component tree, for example
to save the ink in a file or to recognize handwriting. The image is in color. It
can have different content from the page on the tablet:

```tsx
import { createPageCapture } from "remlink/solidrt"

let page = createPageCapture({ width: 1404, height: 1872 })

// Below a parent with layout:
<page.Capture>
  <d-rect color="#fff" />
  <Strokes chunks={input.finished()} />
</page.Capture>

// In an event handler:
let image = await page.capture() // { width, height, data }
```

- The components in `page.Capture` exist only during a capture. They are not
  visible in the window.
- The colors are premultiplied. Areas without content are transparent.
- The app waits for the GPU during a capture. Do not capture each frame.

## Send an image or a video frame

The mirror shows components. Use `sendPixels` for an image that you have in
memory, and `sendTexture` for a texture, such as a video frame:

```ts
import { WAVEFORM } from "remlink/protocol"
import { sendPixels, sendTexture } from "remlink/solidrt"

let rect = { x: 100, y: 200, w: 800, h: 600 }
await sendPixels(tablet, { data: rgba, width: 1600, height: 1200 }, rect, { orientation: "landscape" })
await sendTexture(tablet, video, rect, { waveform: WAVEFORM.ANIMATION })
```

- The functions scale the content to `rect` and convert it to gray.
- `rect` is in the viewer's pixels, as for the mirror.
- The colors must be premultiplied. Transparent pixels become white.
- The promise resolves to `true` when the tablet has drawn the image. Wait for
  it before you send the next video frame.
- The promise resolves to `false` when there is no link or when the link drops.
  In that case, send the image again later.
- You can call the functions from event handlers and callbacks.
- If the mirror has the same area, its next push there removes the image. Give
  the mirror a `region` without the image.

> [!TIP]
> `sendPixels` does the work of [`grayZlib`](api/gray-zlib.md#grayzlib) on the
> GPU. `grayZlib` is for apps without SolidRT. In SolidRT, it takes
> approximately 0.5 s for a full page.

## Test a SolidRT app

Give `fakeServer().spawn` to `createTabletLink`. In `sol test`, the time of the
samples follows `app.advance(ms)`.

## Advanced: your own shader

Most apps do not need this section. Use your own shader for a special effect,
such as a dither pattern or a pencil sketch. Write a function
`float grayAt(ivec2 p)`. It returns the gray at pixel `p` of the tablet, from 0
(black) to 1 (white). This example shows a video in black and white only:

```ts
import { createShaderTexture, glsl } from "@solidrt/core/gpu"
import { WAVEFORM } from "remlink/protocol"
import { grayParams, grayShader, graySize, sendGrayTexture } from "remlink/solidrt"

const FRAME = glsl`
uniform sampler2D uVideo;
uniform vec2 uSize;
float grayAt(ivec2 p) {
  vec2 uv = (vec2(p) - uGrayOrigin + 0.5) / uSize; // the position in the rect
  return grayOf(texture(uVideo, uv)) > 0.5 ? 1.0 : 0.0;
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

`grayShader` gives you two functions for `grayAt`:

| Function | Purpose |
|---|---|
| `float grayOf(vec4 color)` | Returns the gray of a color. Transparent pixels become white. The color must be premultiplied. |
| `vec2 viewerAt(ivec2 p)` | Returns the center of pixel `p` in the viewer's pixels. Use it for a landscape page. |

For a landscape page, give the orientation and the height of the tablet to
`grayParams`. The rectangle is always in the tablet's portrait pixels:

```ts
import { rectToTablet } from "remlink/orientation"
import { grayParams } from "remlink/solidrt"

let area = rectToTablet("landscape", { x: 0, y: 0, w: 1872, h: 700 }, 1404, 1872)
let turned = grayParams(area, { orientation: "landscape", height: 1872 })
```
