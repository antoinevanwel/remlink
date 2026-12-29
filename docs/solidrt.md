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
[install the server itself](#install-the-server-from-the-app). The [API reference](api/solidrt.md)
describes all functions and options.

## Contents

- [Requirements](#requirements)
- [Show a page on the tablet](#show-a-page-on-the-tablet)
- [Connect without the ssh program](#connect-without-the-ssh-program)
- [Install the server from the app](#install-the-server-from-the-app)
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

## Connect without the ssh program

By default, the link starts the `ssh` program of the computer. iOS does not let
an app start a program, and Android has no `ssh`. For these platforms, use
`spawnSsh`. It connects with `flux:ssh`, the SSH client of the SolidRT runtime.

```ts
import { file } from "flux:fs"
import { createTabletLink, spawnSsh, USB_HOST } from "remlink/solidrt"

let tablet = createTabletLink({
  hosts: () => [USB_HOST],
  spawn: spawnSsh(async () => ({
    auth: { privateKey: await file("tablet-key").text() },
    hostKey: await file("tablet-host-key.json").json(),
  })),
})
```

`spawnSsh` does not read `~/.ssh/config`. Write each host as
`user@address` or `address`. The default user is `root`.

Before the first connection, pair the app with the tablet. The app makes a key
of its own and installs it with the password of the tablet. The user finds the
password in the settings of the tablet.

```ts
import { file } from "flux:fs"
import { connect, generateKey, type HostKey } from "flux:ssh"

const INSTALL_KEY = "umask 077; mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"

async function pair(address: string, password: string, accept: (key: HostKey) => Promise<boolean>) {
  let key = generateKey({ comment: "my app" })
  let session = await connect(address, { username: "root", auth: { password }, hostKey: accept })
  try {
    let { success, stderr } = await session.command(INSTALL_KEY, { stdin: `\n${key.publicKey}\n` }).output()
    if (!success) throw new Error(`The tablet did not take the key: ${stderr}`)
    await file("tablet-key").write(key.privateKey, { private: true, atomic: true })
    let { type, fingerprint } = session.hostKey
    await file("tablet-host-key.json").write(JSON.stringify({ type, fingerprint }))
  } finally {
    session.close()
  }
}
```

- `accept` shows the fingerprint of the tablet to the user. It returns `true`
  if the user accepts the fingerprint. This check occurs before the app sends
  the password.
- Pair again if the tablet gets a new host key or loses the key of the app.

If you write your own `spawn` with `flux:ssh`, do not call `kill()` of the
child. It kills the launcher on the tablet, and the tablet's own UI does not
come back. Call `close()` of the child or of the session.

## Install the server from the app

`installServer` downloads the server from GitHub Releases and copies it to the
tablet. It does the same as `deploy.sh`, but it does not need a computer. First
pair the app with the tablet. Then give `installServer` the same host and the
same options as `spawnSsh`:

```ts
import { file } from "flux:fs"
import { installServer, SERVER_VERSION, spawnSsh, USB_HOST } from "remlink/solidrt"

let ssh = async () => ({
  auth: { privateKey: await file("tablet-key").text() },
  hostKey: await file("tablet-host-key.json").json(),
})
let spawn = spawnSsh(ssh) // for createTabletLink

// For an "Install" button:
async function install() {
  await installServer(USB_HOST, ssh, { signal: AbortSignal.timeout(120_000) })
}

// For an "Update" button:
function hasOtherServer() {
  let status = tablet.status()
  return status.state === "connected" && status.hello.server !== SERVER_VERSION
}
```

- The device must have access to the internet and to the tablet at the same
  time. The download is approximately 5 MB.
- The promise rejects if the installation fails. Show the message of the error
  to the user. The tablet keeps the server that it had.
- If the link has the status `error`, it tries again after 3 s. It then finds
  the new server.
- If the link is connected, the old server continues. To use the new server,
  call `disconnect()` and then `connect()`.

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
