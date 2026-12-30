# remlink/protocol

The sample types, the constants, the gray conversion and the frame codecs.
Most apps do not use the codecs, because `createLink` uses them.

## Functions

### encodeImage()

```ts
function encodeImage(
   seq: number, 
   rect: Rect, 
   data: Uint8Array, 
   encoding?: Encoding, 
   waveform?: Waveform
): Uint8Array;
```

Makes an IMAGE frame. `data` is 8-bit gray, one byte for each pixel: 0 is
black, 255 is white. Compress `data` first, as `encoding` tells. For zlib,
use the output of `CompressionStream("deflate")`.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `seq` | `number` | - |
| `rect` | [`Rect`](#rect) | - |
| `data` | `Uint8Array` | - |
| `encoding?` | [`Encoding`](#encoding-1) | `ENCODING.RAW` |
| `waveform?` | [`Waveform`](#waveform-1) | `WAVEFORM.AUTO` |

#### Returns

`Uint8Array`

***

### encodeClear()

```ts
function encodeClear(waveform?: Waveform): Uint8Array;
```

Makes a CLEAR frame, which makes the screen white.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `waveform?` | [`Waveform`](#waveform-1) | `WAVEFORM.AUTO` |

#### Returns

`Uint8Array`

***

### encodeSetInk()

```ts
function encodeSetInk(on: boolean, area?: Rect[]): Uint8Array;
```

Makes a SET_INK frame, which sets where the server draws the ink. If `on` is
`false`, the server draws no ink. If `on` is `true` and `area` is empty, it
draws on the full screen.

With rectangles in `area`, the server draws only the strokes that start in a
rectangle, and only the parts that stay in the rectangles. A server with a
`proto` before 3 ignores the rectangles.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `on` | `boolean` | - |
| `area?` | [`Rect`](#rect)[] | `[]` |

#### Returns

`Uint8Array`

***

### encodeBye()

```ts
function encodeBye(): Uint8Array;
```

Makes a BYE frame, which tells the server to quit.

#### Returns

`Uint8Array`

***

### encodePing()

```ts
function encodePing(): Uint8Array;
```

Makes a PING frame, which tells the server that the link is up.

#### Returns

`Uint8Array`

***

### rgbaToGray()

```ts
function rgbaToGray(
   rgba: Uint8Array, 
   width: number, 
   height: number
): Uint8Array<ArrayBuffer>;
```

Converts premultiplied RGBA (8 bits for each channel) to 8-bit gray, on a
white background. It uses the Rec. 601 luma.

For an app built with SolidRT, `sendPixels` from `remlink/solidrt` is faster.
It does this work on the GPU.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `rgba` | `Uint8Array` |
| `width` | `number` |
| `height` | `number` |

#### Returns

`Uint8Array`\<`ArrayBuffer`\>

***

### cropGray()

```ts
function cropGray<B extends ArrayBufferLike>(
   gray: Uint8Array<B>, 
   width: number, 
   r: Rect
): Uint8Array<ArrayBuffer> | Uint8Array<B>;
```

Gets the bytes of `r` from a gray image that is `width` pixels wide. The
result is the data of an IMAGE for that rectangle.

`r` must be fully in the image. Use `clip` from `remlink/rect` first. If `r`
has the full width, the result is a view into `gray`, not a copy.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-b"></a> `B` *extends* `ArrayBufferLike` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `gray` | `Uint8Array`\<`B`\> |
| `width` | `number` |
| `r` | [`Rect`](#rect) |

#### Returns

`Uint8Array`\<`ArrayBuffer`\> \| `Uint8Array`\<`B`\>

***

### rotateGrayCounterClockwise()

```ts
function rotateGrayCounterClockwise(
   gray: Uint8Array, 
   width: number, 
   height: number
): Uint8Array<ArrayBuffer>;
```

Turns a gray image a quarter turn counterclockwise. A `width` x `height`
image becomes `height` x `width`. Use it to turn a landscape page to the
tablet's portrait pixels.

For an app built with SolidRT, `sendPixels` from `remlink/solidrt` is faster.
It does this work on the GPU.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `gray` | `Uint8Array` |
| `width` | `number` |
| `height` | `number` |

#### Returns

`Uint8Array`\<`ArrayBuffer`\>

***

### encodeHello()

```ts
function encodeHello(hello: Omit<Hello, "type">): Uint8Array;
```

Makes a HELLO frame, the first frame of a server.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `hello` | `Omit`\<[`Hello`](#hello), `"type"`\> |

#### Returns

`Uint8Array`

***

### encodePen()

```ts
function encodePen(samples: PenSample[]): Uint8Array;
```

Makes a PEN frame. It rounds positions to 1/16 pixel and pressure to 4096 steps.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`PenSample`](#pensample)[] |

#### Returns

`Uint8Array`

***

### encodeTouch()

```ts
function encodeTouch(samples: TouchSample[]): Uint8Array;
```

Makes a TOUCH frame. It rounds positions to 1/16 pixel and pressure to 256 steps.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`TouchSample`](#touchsample)[] |

#### Returns

`Uint8Array`

***

### encodeAck()

```ts
function encodeAck(seq: number): Uint8Array;
```

Makes an ACK frame: the server has drawn the IMAGE with this `seq`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `seq` | `number` |

#### Returns

`Uint8Array`

***

### encodePower()

```ts
function encodePower(): Uint8Array;
```

Makes a POWER frame: the user pressed the power button of the tablet.

#### Returns

`Uint8Array`

## Classes

### FrameDecoder

Reads the frames that the server writes to its stdout.

#### Extends

- `FrameReader`\<[`DeviceFrame`](#deviceframe)\>

#### Constructors

##### Constructor

```ts
new FrameDecoder(): FrameDecoder;
```

###### Returns

[`FrameDecoder`](#framedecoder)

###### Overrides

`FrameReader<DeviceFrame>.constructor`

#### Methods

##### push()

```ts
push(chunk: Uint8Array): DeviceFrame[];
```

Takes the next bytes. Returns the frames that are complete.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `chunk` | `Uint8Array` |

###### Returns

[`DeviceFrame`](#deviceframe)[]

###### Inherited from

`FrameReader.push`

***

### HostFrameDecoder

Reads the frames that the computer writes to the stdin of the server. Use it
for tests and fake servers.

#### Extends

- `FrameReader`\<[`HostFrame`](#hostframe)\>

#### Constructors

##### Constructor

```ts
new HostFrameDecoder(): HostFrameDecoder;
```

###### Returns

[`HostFrameDecoder`](#hostframedecoder)

###### Overrides

`FrameReader<HostFrame>.constructor`

#### Methods

##### push()

```ts
push(chunk: Uint8Array): HostFrame[];
```

Takes the next bytes. Returns the frames that are complete.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `chunk` | `Uint8Array` |

###### Returns

[`HostFrame`](#hostframe)[]

###### Inherited from

`FrameReader.push`

## Variables

### PROTOCOL\_VERSION

```ts
const PROTOCOL_VERSION: 5 = 5;
```

The protocol version of these sources. Version 2 added TOUCH. Version 3
added the rectangles of SET_INK. Version 4 sends the pen samples before an
ACK. Version 5 added POWER.

***

### FRAME

```ts
const FRAME: {
  HELLO: 1;
  PEN: 2;
  ACK: 3;
  TOUCH: 4;
  POWER: 5;
  IMAGE: 129;
  CLEAR: 130;
  SET_INK: 131;
  BYE: 132;
  PING: 133;
};
```

The type byte of each frame.

#### Type Declaration

| Name | Type | Default value |
| ------ | ------ | ------ |
| <a id="property-hello"></a> `HELLO` | `1` | `0x01` |
| <a id="property-pen"></a> `PEN` | `2` | `0x02` |
| <a id="property-ack"></a> `ACK` | `3` | `0x03` |
| <a id="property-touch"></a> `TOUCH` | `4` | `0x04` |
| <a id="property-power"></a> `POWER` | `5` | `0x05` |
| <a id="property-image"></a> `IMAGE` | `129` | `0x81` |
| <a id="property-clear"></a> `CLEAR` | `130` | `0x82` |
| <a id="property-set_ink"></a> `SET_INK` | `131` | `0x83` |
| <a id="property-bye"></a> `BYE` | `132` | `0x84` |
| <a id="property-ping"></a> `PING` | `133` | `0x85` |

***

### MAX\_FRAME

```ts
const MAX_FRAME: number;
```

The maximum length of a frame, in bytes.

***

### SUBPIXEL

```ts
const SUBPIXEL: 16 = 16;
```

The number of position steps in a pixel, in PEN and TOUCH frames.

***

### MAX\_PRESSURE

```ts
const MAX_PRESSURE: 4095 = 4095;
```

The maximum pressure in a PEN frame.

***

### MAX\_TOUCH\_PRESSURE

```ts
const MAX_TOUCH_PRESSURE: 255 = 255;
```

The maximum pressure in a TOUCH frame.

***

### ENCODING

```ts
const ENCODING: {
  RAW: 0;
  ZLIB: 1;
};
```

How the data of an IMAGE is compressed: not at all, or with zlib.

#### Type Declaration

| Name | Type | Default value |
| ------ | ------ | ------ |
| <a id="property-raw"></a> `RAW` | `0` | `0` |
| <a id="property-zlib"></a> `ZLIB` | `1` | `1` |

***

### WAVEFORM

```ts
const WAVEFORM: {
  AUTO: 0;
  ANIMATION: 1;
  MONO: 2;
  PEN: 3;
};
```

How the tablet refreshes the area of an IMAGE, or the screen of a CLEAR.

`AUTO` refreshes in grays. It is the default. The other values use a fast
mode that shows only black and white, for video or animation. About 1 s
after the last image, the area goes back to grays. This also removes the
ghost images of the fast mode.

#### Type Declaration

| Name | Type | Default value |
| ------ | ------ | ------ |
| <a id="property-auto"></a> `AUTO` | `0` | `0` |
| <a id="property-animation"></a> `ANIMATION` | `1` | `1` |
| <a id="property-mono"></a> `MONO` | `2` | `2` |
| <a id="property-pen-1"></a> `PEN` | `3` | `3` |

## Type Aliases

### Encoding

```ts
type Encoding = typeof ENCODING[keyof typeof ENCODING];
```

A value of [ENCODING](#encoding).

***

### Waveform

```ts
type Waveform = typeof WAVEFORM[keyof typeof WAVEFORM];
```

A value of [WAVEFORM](#waveform).

***

### Rect

```ts
type Rect = {
  x: number;
  y: number;
  w: number;
  h: number;
};
```

A rectangle of the screen, in screen pixels.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-x"></a> `x` | `number` |
| <a id="property-y"></a> `y` | `number` |
| <a id="property-w"></a> `w` | `number` |
| <a id="property-h"></a> `h` | `number` |

***

### Hello

```ts
type Hello = {
  type: "hello";
  proto: number;
  width: number;
  height: number;
  firmware: string;
  server: string;
};
```

The first frame of a server. Touch input needs `proto` 2 or later. Ink rectangles need `proto` 3 or later. The option `ink` of a mirror needs `proto` 4 or later. The power button needs `proto` 5 or later.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-type"></a> `type` | `"hello"` | - |
| <a id="property-proto"></a> `proto` | `number` | The protocol version of the server. |
| <a id="property-width"></a> `width` | `number` | The width of the screen, in pixels. |
| <a id="property-height"></a> `height` | `number` | The height of the screen, in pixels. |
| <a id="property-firmware"></a> `firmware` | `string` | The firmware version of the tablet. |
| <a id="property-server"></a> `server` | `string` | The version of the server. |

***

### PenSample

```ts
type PenSample = {
  t: number;
  x: number;
  y: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
  distance: number;
  touching: boolean;
  eraser: boolean;
  inRange: boolean;
  sideButton: boolean;
  cancelled?: true;
};
```

One report of the pen.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-t"></a> `t` | `number` | Time in ms from the start of the server. |
| <a id="property-x-1"></a> `x` | `number` | Position in screen pixels, with fractions. |
| <a id="property-y-1"></a> `y` | `number` | Position in screen pixels, with fractions. |
| <a id="property-pressure"></a> `pressure` | `number` | 0 to 1. |
| <a id="property-tiltx"></a> `tiltX` | `number` | -9000 to 9000. |
| <a id="property-tilty"></a> `tiltY` | `number` | -9000 to 9000. |
| <a id="property-distance"></a> `distance` | `number` | The hover distance, 0 to 255. |
| <a id="property-touching"></a> `touching` | `boolean` | The pen is on the screen. |
| <a id="property-eraser"></a> `eraser` | `boolean` | The eraser end is in use. |
| <a id="property-inrange"></a> `inRange` | `boolean` | The pen is on or near the screen. |
| <a id="property-sidebutton"></a> `sideButton` | `boolean` | The side button is pressed. |
| <a id="property-cancelled"></a> `cancelled?` | `true` | The stroke ended without a lift, because the link dropped or disconnected. It is not a tap. The link sets this field, not the server. |

***

### TouchSample

```ts
type TouchSample = {
  t: number;
  id: number;
  x: number;
  y: number;
  pressure: number;
  size: number;
  touching: boolean;
  cancelled?: true;
};
```

One report of one contact on the touchscreen: a finger, or a hand that rests
on the screen. All samples of a contact have the same `id`. In the last
sample, `touching` is `false`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-t-1"></a> `t` | `number` | Time in ms from the start of the server. It is the same clock as in [PenSample](#pensample). |
| <a id="property-id"></a> `id` | `number` | Identifies the contact while it is down. After the lift, a new contact can get the same `id`. |
| <a id="property-x-2"></a> `x` | `number` | Position in screen pixels, with fractions. In the last sample, it is the position of the lift. |
| <a id="property-y-2"></a> `y` | `number` | - |
| <a id="property-pressure-1"></a> `pressure` | `number` | 0 to 1. It is 0 in the last sample. |
| <a id="property-size"></a> `size` | `number` | The longer axis of the contact, 0 to 255, in units of the touchscreen. It is 0 in the last sample. |
| <a id="property-touching-1"></a> `touching` | `boolean` | `false` in the last sample of a contact. |
| <a id="property-cancelled-1"></a> `cancelled?` | `true` | The contact ended without a lift, so it is not a tap. The link dropped or disconnected, or `PalmFilter` found that the contact is the hand. The server never sets this field. |

***

### DeviceFrame

```ts
type DeviceFrame = 
  | Hello
  | {
  type: "pen";
  samples: PenSample[];
}
  | {
  type: "touch";
  samples: TouchSample[];
}
  | {
  type: "ack";
  seq: number;
}
  | {
  type: "power";
}
  | {
  type: "unknown";
  code: number;
};
```

A frame from the server to the computer, as [FrameDecoder](#framedecoder) reads it.

***

### HostFrame

```ts
type HostFrame = 
  | {
  type: "image";
  seq: number;
  rect: Rect;
  encoding: Encoding;
  waveform: Waveform;
  data: Uint8Array;
}
  | {
  type: "clear";
  waveform: Waveform;
}
  | {
  type: "setInk";
  on: boolean;
  area: Rect[];
}
  | {
  type: "bye";
}
  | {
  type: "ping";
}
  | {
  type: "unknown";
  code: number;
};
```

A frame from the computer to the server, as [HostFrameDecoder](#hostframedecoder) reads it.
