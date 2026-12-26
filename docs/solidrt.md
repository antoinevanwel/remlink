# Use remlink with SolidRT

`remlink/solidrt` connects an app built with [SolidRT](https://solidrt.com) to the
tablet. It gives you these parts:

- A link with signals for its status.
- A mirror that shows a part of your component tree on the tablet.
- The pen strokes, for your own page.
- The pen and touch input, for a page with ink and buttons.
- Shader functions that make gray images on the GPU.

To install remlink and the server, first do steps 1 to 3 of the
[quick start](../README.md#quick-start). The [API reference](api/solidrt.md)
describes all functions and options.

## Contents

- [Requirements](#requirements)
- [Show a page on the tablet](#show-a-page-on-the-tablet)
- [Use the pen and touch input](#use-the-pen-and-touch-input)
- [Send your own shader](#send-your-own-shader)
- [Test a SolidRT app](#test-a-solidrt-app)

## Requirements

Your app must have `@solidrt/core` and `solid-js`. They are optional peer
dependencies of remlink. No other remlink module uses them.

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
that changed.

`Capture` has these rules:

- Mount it one time only.
- Put it below a parent with layout, such as `<view>`. Do not put it in a `d-*`
  element.
- It is not visible in the window. To show the page there also, render the page
  a second time.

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
[`createTabletInk`](api/solidrt.md#createtabletink) instead. Give it the ink samples
yourself. For a landscape page, first convert them with `penToViewer`.

## Send your own shader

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
  return grayOf(texture(uVideo, uv));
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

This example sends a full landscape page that you have as RGBA pixels:

```ts
import { createShaderTexture, createTexture, glsl } from "@solidrt/core/gpu"
import { grayParams, grayShader, graySize, sendGrayTexture } from "remlink/solidrt"

const PAGE = glsl`
uniform sampler2D uPage;
uniform vec2 uPageSize;
float grayAt(ivec2 p) {
  return grayOf(texture(uPage, viewerAt(p) / uPageSize));
}
`
let page = createTexture(rgba, 1872, 1404)
let screen = { x: 0, y: 0, w: 1404, h: 1872 } // always the tablet's portrait pixels
let size = graySize(screen)
let params = { ...grayParams(screen, { orientation: "landscape", height: 1872 }), uPageSize: [1872, 1404] }
let packed = createShaderTexture(grayShader(PAGE), size.width, size.height, params, { textures: { uPage: page }, filter: "nearest" })
await sendGrayTexture(tablet, packed, screen)
```

For a part of the page, convert its rectangle with `rectToTablet` from
`remlink/orientation`. The mirror does all these steps itself.

> [!TIP]
> The mirror and `grayShader` do the same work as
> [`grayZlib`](api/gray-zlib.md#grayzlib),
> [`rgbaToGray`](api/protocol.md#rgbatogray) and
> [`rotateGrayCounterClockwise`](api/protocol.md#rotategraycounterclockwise), but
> on the GPU. Use them in a SolidRT app. The three functions are for apps without
> SolidRT. In SolidRT, they take approximately 0.5 s for a full page.

## Test a SolidRT app

Give `fakeServer().spawn` to `createTabletLink`. In `sol test`, the time of the
samples follows `app.advance(ms)`.
