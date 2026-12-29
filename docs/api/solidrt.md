# remlink/solidrt

Connects a SolidRT app to the tablet. Call the `create...` functions in a
component body. They stop when the component unmounts.

## Functions

### createPageCapture()

```ts
function createPageCapture(size: CaptureSize | (() => CaptureSize)): {
  capture: () => Promise<Pixels>;
  Capture: (props: {
     children: Element;
  }) => Element;
};
```

Makes an image of a part of the component tree, for example only the ink.
Put that part in `<page.Capture>`, and call `page.capture()`. Call this
function in a component body.

`size` is the size of the image. If you give a function, the capture follows
its signals.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `size` | [`CaptureSize`](#capturesize) \| (() => [`CaptureSize`](#capturesize)) |

#### Returns

| Name | Type | Description |
| ------ | ------ | ------ |
| `capture()` | () => `Promise`\<[`Pixels`](pixels.md#pixels)\> | Resolves to the image, in color. It contains all changes that you made before the call. Areas without content are transparent. Rejects when `Capture` is not mounted. The app waits for the GPU, so do not call it for each frame. |
| `Capture()` | (`props`: \{ `children`: `Element`; \}) => `Element` | The component that contains the content of the image. Mount it one time, below a parent with layout such as `<view>`. It is not visible in the window. Its children exist only during a capture. |

***

### grayShader()

```ts
function grayShader(source: string, layout?: GrayLayout): string;
```

Makes a fragment shader for `createShaderTexture`. The texture then holds a
rectangle of the tablet's screen, in gray.

`source` must contain your uniforms and the function `float grayAt(ivec2
p)`. The function returns the gray at pixel `p` of the tablet's screen, in
the tablet's own pixels. Do not write a `main()` or a `#version` line in
`source`.

The shader declares these names before `source`, and `grayAt` can use them:

| Name | Purpose |
| --- | --- |
| `float grayOf(vec4 color)` | Returns the gray of a premultiplied color, on a white background. |
| `vec2 viewerAt(ivec2 p)` | Returns the center of pixel `p` in the viewer's pixels. For a landscape page, give `view` to `grayParams`. |
| `uniform vec2 uGrayOrigin` | The top left corner of the rectangle. For example, `p - ivec2(uGrayOrigin)` is the pixel in the rectangle. |

Set the size of the texture with `graySize(rect, layout)`, and its params
with `grayParams(rect)`. When the rectangle changes, set the two again with
`setTargetSize` and `setTargetParams`.

For a packed texture, a width that is a multiple of 4 is faster. With a
different width, each row ends with unused pixels, and `sendGrayTexture`
must copy all rows to remove them.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `source` | `string` | - |
| `layout?` | [`GrayLayout`](#graylayout) | `"packed"` |

#### Returns

`string`

***

### graySize()

```ts
function graySize(rect: Rect, layout?: GrayLayout): {
  width: number;
  height: number;
};
```

Returns the size of the texture for `rect`. A packed texture is `ceil(w /
4)` x `h` texels. A plain texture is `w` x `h` texels.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `rect` | [`Rect`](protocol.md#rect) | - |
| `layout?` | [`GrayLayout`](#graylayout) | `"packed"` |

#### Returns

```ts
{
  width: number;
  height: number;
}
```

| Name | Type |
| ------ | ------ |
| `width` | `number` |
| `height` | `number` |

***

### grayParams()

```ts
function grayParams(rect: Rect, view?: GrayView): {
[param: string]: number | number[];
  uGrayOrigin: [number, number];
};
```

Returns the params that the shader of [grayShader](#grayshader) needs for `rect`,
a rectangle in the tablet's own pixels.

Give `view` only if `grayAt` uses `viewerAt`. Without `view`, `viewerAt`
uses portrait.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `rect` | [`Rect`](protocol.md#rect) |
| `view?` | [`GrayView`](#grayview) |

#### Returns

```ts
{
[param: string]: number | number[];
  uGrayOrigin: [number, number];
}
```

| Name | Type |
| ------ | ------ |
| `uGrayOrigin` | \[`number`, `number`\] |

***

### sendGrayTexture()

```ts
function sendGrayTexture(
   link: Pick<Link, "sendImage">, 
   texture: TextureId, 
   rect: Rect, 
   waveform?: Waveform
): Promise<boolean>;
```

Sends a packed gray texture to `rect` on the tablet's screen. The texture
must contain only the pixels of `rect`. The function reads the texture
without a wait in the frame, compresses the data and sends it with
`waveform`.

Resolves to `true` when the tablet has drawn the image. Resolves to `false`
when there is no link or when the link drops. In that case, send the area
again later. Rejects when the size of the texture is not `graySize(rect)`,
or when the texture cannot be read.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `link` | `Pick`\<[`Link`](link.md#link), `"sendImage"`\> | - |
| `texture` | `TextureId` | - |
| `rect` | [`Rect`](protocol.md#rect) | - |
| `waveform?` | [`Waveform`](protocol.md#waveform-1) | `WAVEFORM.AUTO` |

#### Returns

`Promise`\<`boolean`\>

***

### createTabletInk()

```ts
function createTabletInk(): {
  push: (samples: PenSample[]) => void;
  clear: () => Rect | null;
  undo: () => Rect | null;
  redo: () => Rect | null;
  canUndo: SourceAccessor<boolean>;
  canRedo: SourceAccessor<boolean>;
  finished: SourceAccessor<Chunk[]>;
  live: SourceAccessor<Chunk | null>;
  hover: SourceAccessor<Hover | null>;
  strokeArea: SourceAccessor<Rect | null>;
};
```

Keeps the pen strokes, so that you can draw them on your own page. Call it
in a component body. Call `push()`, `clear()`, `undo()` and `redo()`
from link callbacks and event handlers.

#### Returns

| Name | Type | Description |
| ------ | ------ | ------ |
| `push()` | (`samples`: [`PenSample`](protocol.md#pensample)[]) => `void` | Adds the samples that are ink. Use the `ink` of `PenRouter`, or all samples if the page has no targets. |
| `clear()` | () => [`Rect`](protocol.md#rect) \| `null` | Removes all strokes. Returns the area that the server's ink can have changed since the last clear, for `requestPush`. Returns `null` when there is no such area. A stroke in progress continues from its next sample. You cannot undo a clear: `undo()` and `redo()` start again. |
| `undo()` | () => [`Rect`](protocol.md#rect) \| `null` | Removes the last completed stroke, also if it is a stroke of the eraser. Returns its area, for `requestPush`. Returns `null` when there is no stroke to undo. |
| `redo()` | () => [`Rect`](protocol.md#rect) \| `null` | Puts back the last stroke that `undo()` removed. Returns its area, for `requestPush`. Returns `null` when there is no stroke to put back. When a new stroke is complete, you cannot redo the older ones. |
| `canUndo` | `SourceAccessor`\<`boolean`\> | A signal that is `true` when `undo()` can remove a stroke. |
| `canRedo` | `SourceAccessor`\<`boolean`\> | A signal that is `true` when `redo()` can put back a stroke. |
| `finished` | `SourceAccessor`\<[`Chunk`](strokes.md#chunk)[]\> | A signal with the completed chunks, in drawing order. |
| `live` | `SourceAccessor`\<[`Chunk`](strokes.md#chunk) \| `null`\> | A signal with the chunk in progress, or `null`. |
| `hover` | `SourceAccessor`\<[`Hover`](strokes.md#hover) \| `null`\> | A signal with the hover position of the pen, or `null`. |
| `strokeArea` | `SourceAccessor`\<[`Rect`](protocol.md#rect) \| `null`\> | A signal with the area of the stroke in progress, or `null` when the pen is up. The mirror uses it, if you give the ink to its option `ink`. |

***

### Strokes()

```ts
function Strokes(props: {
  chunks: Chunk[];
  live?: Chunk | null;
  hover?: Hover | null;
}): Element;
```

Draws the chunks in the same style as the server: black ink, a white eraser
and round line ends.

In the capture for the tablet, give it only `chunks`, because the server
draws the stroke in progress. In a window, also give it `live`, and `hover`
to show a ring at the pen position.

It renders `d-*` elements. Its parent must use the same pixels as the
samples. Put the buttons after it, so that they are above the ink.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `props` | \{ `chunks`: [`Chunk`](strokes.md#chunk)[]; `live?`: [`Chunk`](strokes.md#chunk) \| `null`; `hover?`: [`Hover`](strokes.md#hover) \| `null`; \} |
| `props.chunks` | [`Chunk`](strokes.md#chunk)[] |
| `props.live?` | [`Chunk`](strokes.md#chunk) \| `null` |
| `props.hover?` | [`Hover`](strokes.md#hover) \| `null` |

#### Returns

`Element`

***

### createTabletInput()

```ts
function createTabletInput<Id extends string>(options: TabletInputOptions<Id>): {
  finished: SourceAccessor<Chunk[]>;
  live: SourceAccessor<Chunk | null>;
  hover: SourceAccessor<Hover | null>;
  clear: () => Rect | null;
  undo: () => Rect | null;
  redo: () => Rect | null;
  canUndo: SourceAccessor<boolean>;
  canRedo: SourceAccessor<boolean>;
  strokeArea: SourceAccessor<Rect | null>;
};
```

Connects the pen and the fingers to a page with ink and buttons. It calls
`setInk` itself, so the server does not draw ink on the targets. When the
component unmounts, the link keeps the last ink area.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id-1"></a> `Id` *extends* `string` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`TabletInputOptions`](#tabletinputoptions)\<`Id`\> |

#### Returns

| Name | Type | Default value | Description |
| ------ | ------ | ------ | ------ |
| `finished` | `SourceAccessor`\<[`Chunk`](strokes.md#chunk)[]\> | `ink.finished` | A signal with the completed chunks. Give it to `Strokes`, for the tablet and for a window. |
| `live` | `SourceAccessor`\<[`Chunk`](strokes.md#chunk) \| `null`\> | `ink.live` | A signal with the chunk in progress, or `null`. Give it to `Strokes` in a window only. |
| `hover` | `SourceAccessor`\<[`Hover`](strokes.md#hover) \| `null`\> | `ink.hover` | A signal with the hover position of the pen, or `null`. Give it to `Strokes` in a window only. |
| `clear()` | () => [`Rect`](protocol.md#rect) \| `null` | `ink.clear` | Removes all strokes. Returns the area to push to the tablet with `requestPush`, or `null` when there was no ink. A stroke in progress stays ink, as on the server, also when it then crosses a target. Removes all strokes. Returns the area that the server's ink can have changed since the last clear, for `requestPush`. Returns `null` when there is no such area. A stroke in progress continues from its next sample. You cannot undo a clear: `undo()` and `redo()` start again. |
| `undo()` | () => [`Rect`](protocol.md#rect) \| `null` | `ink.undo` | Removes the last completed stroke, also if it is a stroke of the eraser. Returns the area to push to the tablet with `requestPush`, or `null` when there is no stroke to undo. You cannot undo `clear()`. Removes the last completed stroke, also if it is a stroke of the eraser. Returns its area, for `requestPush`. Returns `null` when there is no stroke to undo. |
| `redo()` | () => [`Rect`](protocol.md#rect) \| `null` | `ink.redo` | Puts back the last stroke that `undo()` removed. Returns the area to push to the tablet with `requestPush`, or `null` when there is no stroke to put back. When a new stroke is complete, you cannot redo the older ones. Puts back the last stroke that `undo()` removed. Returns its area, for `requestPush`. Returns `null` when there is no stroke to put back. When a new stroke is complete, you cannot redo the older ones. |
| `canUndo` | `SourceAccessor`\<`boolean`\> | `ink.canUndo` | A signal that is `true` when `undo()` can remove a stroke. |
| `canRedo` | `SourceAccessor`\<`boolean`\> | `ink.canRedo` | A signal that is `true` when `redo()` can put back a stroke. |
| `strokeArea` | `SourceAccessor`\<[`Rect`](protocol.md#rect) \| `null`\> | `ink.strokeArea` | A signal with the area of the stroke in progress, or `null` when there is none. The mirror uses it, if you give the input to its option `ink`. |

***

### installServer()

```ts
function installServer(
   host: string, 
   ssh: SshOptionsFor, 
   options?: InstallOptions
): Promise<void>;
```

Installs the server on the tablet, or updates it. The server is a part of
the app, so this does not need the internet. It does not need an `ssh`
program, so it also works on iOS and Android.

`host` and `ssh` are the same as for the link and [spawnSsh](#spawnssh). The
promise rejects with an `SshError` of `flux:ssh` if the login fails or the
connection drops, and with a [SetupError](#setuperror) if the tablet does not take
the files. The tablet then keeps the server that it had.

You can call the function during a session. The new server starts at the
next connection. To install and connect again in one step, use
[updateServer](#updateserver).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `host` | `string` |
| `ssh` | [`SshOptionsFor`](#sshoptionsfor) |
| `options?` | [`InstallOptions`](#installoptions) |

#### Returns

`Promise`\<`void`\>

***

### serverState()

```ts
function serverState(hello: Pick<Hello, "server">): "current" | "older" | "newer";
```

Compares the server on the tablet with [SERVER\_VERSION](#server_version). Offer an
update only for `"older"`. A `"newer"` server comes from an app with a newer
remlink, and it also works with this app.

A version that is not three numbers, such as `"fake"` of `fakeServer()`,
gives `"current"`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `hello` | `Pick`\<[`Hello`](protocol.md#hello), `"server"`\> |

#### Returns

`"current"` \| `"older"` \| `"newer"`

***

### updateServer()

```ts
function updateServer(
   link: {
  remoteCommand: string;
  onStatus(fn: (status: LinkStatus) => void): () => boolean;
  onPen(fn: (samples: PenSample[]) => void): () => boolean;
  onTouch(fn: (samples: TouchSample[]) => void): () => boolean;
  onHello(fn: (hello: Hello) => void): () => boolean;
  connect(): void;
  disconnect(): void;
  dispose(): void;
  setInk(area: InkArea): void;
  clear(waveform: Waveform): Promise<boolean>;
  sendImage: (rect: Rect, data: Uint8Array, encoding: Encoding, waveform: Waveform) => Promise<boolean>;
  sendPage: (zlibGray: Uint8Array, width: number, height: number, waveform: Waveform) => Promise<boolean>;
  status: SourceAccessor<LinkStatus>;
  isConnected: () => boolean;
  hellos: SourceAccessor<number>;
}, 
   ssh: SshOptionsFor, 
   options?: UpdateOptions
): Promise<Hello>;
```

Installs the server on the tablet that `link` is connected to, and connects
again. The screen of the tablet is then blank, as after each connection.

`ssh` is the same as for [spawnSsh](#spawnssh). The path on the tablet is the
`remoteCommand` of the link.

Resolves when the new server has sent its HELLO. Rejects with the errors of
[installServer](#installserver), and with a [SetupError](#setuperror) with the code `"start"`
if the first connection after the installation fails. The link then tries
again, as after each error, and can still connect. If you call `disconnect()`
during the update, or the link stops with its component, the promise also
rejects with `"start"`, and the link stays disconnected.

#### Parameters

| Parameter | Type | Description |
| ------ | ------ | ------ |
| `link` | \{ `remoteCommand`: `string`; `onStatus`(`fn`: (`status`: [`LinkStatus`](link.md#linkstatus)) => `void`): () => `boolean`; `onPen`(`fn`: (`samples`: [`PenSample`](protocol.md#pensample)[]) => `void`): () => `boolean`; `onTouch`(`fn`: (`samples`: [`TouchSample`](protocol.md#touchsample)[]) => `void`): () => `boolean`; `onHello`(`fn`: (`hello`: [`Hello`](protocol.md#hello)) => `void`): () => `boolean`; `connect`(): `void`; `disconnect`(): `void`; `dispose`(): `void`; `setInk`(`area`: [`InkArea`](link.md#inkarea)): `void`; `clear`(`waveform`: [`Waveform`](protocol.md#waveform-1)): `Promise`\<`boolean`\>; `sendImage`: (`rect`: [`Rect`](protocol.md#rect), `data`: `Uint8Array`, `encoding`: [`Encoding`](protocol.md#encoding-1), `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\>; `sendPage`: (`zlibGray`: `Uint8Array`, `width`: `number`, `height`: `number`, `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\>; `status`: `SourceAccessor`\<[`LinkStatus`](link.md#linkstatus)\>; `isConnected`: () => `boolean`; `hellos`: `SourceAccessor`\<`number`\>; \} | - |
| `link.remoteCommand` | `string` | The path of the launcher on the tablet, from the options. |
| `link.onStatus` | (`fn`: (`status`: [`LinkStatus`](link.md#linkstatus)) => `void`) => () => `boolean` | Calls `fn` with each new status. |
| `link.onPen` | (`fn`: (`samples`: [`PenSample`](protocol.md#pensample)[]) => `void`) => () => `boolean` | Calls `fn` with each batch of pen samples. If the link drops or you call `disconnect()` while the pen is on or near the screen, `fn` gets one more sample. That sample has `cancelled` set, and `touching` and `inRange` are `false`. Thus each stroke has an end. |
| `link.onTouch` | (`fn`: (`samples`: [`TouchSample`](protocol.md#touchsample)[]) => `void`) => () => `boolean` | Calls `fn` with each batch of touch samples. A hand that rests on the screen also gives samples. Use `PalmFilter` to remove them. If the link drops or you call `disconnect()` while a contact is down, the contact gets a last sample with `cancelled` set. The finger did not lift, so this is not a tap. |
| `link.onHello` | (`fn`: (`hello`: [`Hello`](protocol.md#hello)) => `void`) => () => `boolean` | Calls `fn` after each connection. The screen is then blank, so send the page here. |
| `link.connect` | () => `void` | Connects. If the link drops, it connects again until you stop it. After `dispose()`, it does nothing. |
| `link.disconnect` | () => `void` | Tells the server to quit. The tablet's own UI comes back. If `ssh` does not stop, the link kills it. |
| `link.dispose` | () => `void` | Kills the session immediately. It does not tell the server to quit first. Use it for teardown: the link does not connect again. |
| `link.setInk` | (`area`: [`InkArea`](link.md#inkarea)) => `void` | Sets where the server draws the ink: on the full screen (`true`, the default), nowhere (`false`), or only in a list of rectangles. With rectangles, the server draws a stroke only if it starts in a rectangle. It draws only the parts that stay in the rectangles. `onPen` always gets all samples. You can call this at any time. The link keeps the setting and sends it to each server. A server with a `proto` before 3 does not know rectangles, and draws on the full screen. |
| `link.clear` | (`waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Makes the screen white. Resolves to `true` when the command is sent, because the server does not acknowledge it. Resolves to `false` when there is no link. |
| `link.sendImage` | (`rect`: [`Rect`](protocol.md#rect), `data`: `Uint8Array`, `encoding`: [`Encoding`](protocol.md#encoding-1), `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | - |
| `link.sendPage?` | (`zlibGray`: `Uint8Array`, `width`: `number`, `height`: `number`, `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Sends an image to the full screen. `zlibGray` is gray, compressed with zlib. Resolves to the same values as `sendImage`. |
| `link.status` | `SourceAccessor`\<[`LinkStatus`](link.md#linkstatus)\> | A signal with the current status. |
| `link.isConnected?` | () => `boolean` | Tells if the state is `connected`. It reads the `status` signal. |
| `link.hellos` | `SourceAccessor`\<`number`\> | A signal with the number of connections. The mirror uses it to send the page again. |
| `ssh` | [`SshOptionsFor`](#sshoptionsfor) | - |
| `options?` | [`UpdateOptions`](#updateoptions) | - |

#### Returns

`Promise`\<[`Hello`](protocol.md#hello)\>

***

### spawnSshProgram()

```ts
function spawnSshProgram(target: SpawnTarget): ServerProcess;
```

Starts a session on the tablet with the `ssh` program on the PATH. It uses
`~/.ssh/config` and the keys of the user. iOS and Android do not have this
program: use [spawnSsh](#spawnssh) there.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `target` | [`SpawnTarget`](link.md#spawntarget) |

#### Returns

[`ServerProcess`](link.md#serverprocess)

***

### createTabletLink()

```ts
function createTabletLink(options: TabletLinkOptions): {
  remoteCommand: string;
  onStatus(fn: (status: LinkStatus) => void): () => boolean;
  onPen(fn: (samples: PenSample[]) => void): () => boolean;
  onTouch(fn: (samples: TouchSample[]) => void): () => boolean;
  onHello(fn: (hello: Hello) => void): () => boolean;
  connect(): void;
  disconnect(): void;
  dispose(): void;
  setInk(area: InkArea): void;
  clear(waveform: Waveform): Promise<boolean>;
  sendImage: (rect: Rect, data: Uint8Array, encoding: Encoding, waveform: Waveform) => Promise<boolean>;
  sendPage: (zlibGray: Uint8Array, width: number, height: number, waveform: Waveform) => Promise<boolean>;
  status: SourceAccessor<LinkStatus>;
  isConnected: () => boolean;
  hellos: SourceAccessor<number>;
};
```

Makes a link for a SolidRT app. It is the `Link` of `remlink/link`, but
`status`, `isConnected` and `hellos` are signals.

The screen is blank after each connection. A mirror then sends its page
again. If your app draws something else, send it in an effect on `hellos()`.
In that effect, `isConnected()` is already `true`.

The link reads `hosts` at each connection. For a fixed list, use `() =>
list`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`TabletLinkOptions`](#tabletlinkoptions) |

#### Returns

| Name | Type | Description |
| ------ | ------ | ------ |
| `remoteCommand` | `string` | The path of the launcher on the tablet, from the options. |
| `onStatus()` | (`fn`: (`status`: [`LinkStatus`](link.md#linkstatus)) => `void`) => () => `boolean` | Calls `fn` with each new status. |
| `onPen()` | (`fn`: (`samples`: [`PenSample`](protocol.md#pensample)[]) => `void`) => () => `boolean` | Calls `fn` with each batch of pen samples. If the link drops or you call `disconnect()` while the pen is on or near the screen, `fn` gets one more sample. That sample has `cancelled` set, and `touching` and `inRange` are `false`. Thus each stroke has an end. |
| `onTouch()` | (`fn`: (`samples`: [`TouchSample`](protocol.md#touchsample)[]) => `void`) => () => `boolean` | Calls `fn` with each batch of touch samples. A hand that rests on the screen also gives samples. Use `PalmFilter` to remove them. If the link drops or you call `disconnect()` while a contact is down, the contact gets a last sample with `cancelled` set. The finger did not lift, so this is not a tap. |
| `onHello()` | (`fn`: (`hello`: [`Hello`](protocol.md#hello)) => `void`) => () => `boolean` | Calls `fn` after each connection. The screen is then blank, so send the page here. |
| `connect()` | () => `void` | Connects. If the link drops, it connects again until you stop it. After `dispose()`, it does nothing. |
| `disconnect()` | () => `void` | Tells the server to quit. The tablet's own UI comes back. If `ssh` does not stop, the link kills it. |
| `dispose()` | () => `void` | Kills the session immediately. It does not tell the server to quit first. Use it for teardown: the link does not connect again. |
| `setInk()` | (`area`: [`InkArea`](link.md#inkarea)) => `void` | Sets where the server draws the ink: on the full screen (`true`, the default), nowhere (`false`), or only in a list of rectangles. With rectangles, the server draws a stroke only if it starts in a rectangle. It draws only the parts that stay in the rectangles. `onPen` always gets all samples. You can call this at any time. The link keeps the setting and sends it to each server. A server with a `proto` before 3 does not know rectangles, and draws on the full screen. |
| `clear()` | (`waveform?`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Makes the screen white. Resolves to `true` when the command is sent, because the server does not acknowledge it. Resolves to `false` when there is no link. |
| `sendImage()` | (`rect`: [`Rect`](protocol.md#rect), `data`: `Uint8Array`, `encoding`: [`Encoding`](protocol.md#encoding-1), `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Sends an image to `rect`. Only that rectangle changes. `data` is 8-bit gray, one byte for each pixel: 0 is black, 255 is white. `encoding` tells how `data` is compressed. Resolves to `true` when the tablet has drawn the image. Resolves to `false` when there is no link or when the link drops first. In that case, send the area again later. The tablet can have drawn the image also when the result is `false`, because the answer can get lost. The promise never rejects. |
| `sendPage()` | (`zlibGray`: `Uint8Array`, `width`: `number`, `height`: `number`, `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Sends an image to the full screen. `zlibGray` is gray, compressed with zlib. Resolves to the same values as `sendImage`. |
| `status` | `SourceAccessor`\<[`LinkStatus`](link.md#linkstatus)\> | A signal with the current status. |
| `isConnected()` | () => `boolean` | Tells if the state is `connected`. It reads the `status` signal. |
| `hellos` | `SourceAccessor`\<`number`\> | A signal with the number of connections. The mirror uses it to send the page again. |

***

### createTabletMirror()

```ts
function createTabletMirror(options: TabletMirrorOptions): {
  requestPush: (area: Rect | "all" | null) => void;
  idle: () => Promise<boolean>;
  Capture: (props: {
     children: Element;
  }) => Element;
};
```

Shows a part of the component tree on the tablet. Put that part in `<mirror.Capture>`.
When it changes, call `requestPush` with the area that changed.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`TabletMirrorOptions`](#tabletmirroroptions) |

#### Returns

| Name | Type | Description |
| ------ | ------ | ------ |
| `requestPush()` | (`area`: [`Rect`](protocol.md#rect) \| `"all"` \| `null`) => `void` | Sends an area to the tablet: a rectangle in the viewer's pixels, or "all". If the link drops, the mirror keeps the area for the next push. Areas that wait go to the tablet one by one. The mirror joins areas that are near each other. With the option `ink`, an area where a stroke is in progress waits until the pen lifts. When the orientation or the region changes, push "all" again. |
| `idle()` | () => `Promise`\<`boolean`\> | Waits until no push is in progress. Use it to draw after the mirror. Resolves to `true` when the tablet has drawn all that you asked for. Resolves to `false` when an area still waits, for example for the link or for the pen to lift. Also resolves to `false` when the orientation or the region changed before the tablet drew an area. In that case, push "all". |
| `Capture()` | (`props`: \{ `children`: `Element`; \}) => `Element` | The component that contains the page. Mount it one time, below a parent with layout such as `<view>`. Areas without content are white. |

***

### pairTablet()

```ts
function pairTablet(options: PairOptions): Promise<Pairing>;
```

Logs in on the tablet with its password, and adds a key of the app to it. The
tablet must be on the USB cable. The app does not need the password again.

Store the result, and give it to [loginOptions](#loginoptions). Rejects with an
`SshError` of `flux:ssh`: the code is `"auth"` for a password that is not
correct, and `"unreachable"` or `"timeout"` for a tablet that does not
answer. Rejects with a [SetupError](#setuperror) if the tablet does not take the
key.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`PairOptions`](#pairoptions) |

#### Returns

`Promise`\<[`Pairing`](#pairing)\>

***

### loginOptions()

```ts
function loginOptions(pairing: Pairing): SshOptions;
```

Gives the options for [spawnSsh](#spawnssh), [installServer](#installserver),
[updateServer](#updateserver) and [findWifi](#findwifi). They are the same by USB and by
WiFi.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `pairing` | [`Pairing`](#pairing) |

#### Returns

[`SshOptions`](#sshoptions)

***

### sendPixels()

```ts
function sendPixels(
   link: Pick<Link, "status" | "sendImage">, 
   pixels: Pixels, 
   rect: Rect, 
   options?: SendOptions
): Promise<boolean>;
```

Sends an image in memory to `rect` on the tablet's screen, for example a
decoded picture. The function scales the image to `rect` and converts it to
gray on the GPU. Transparent pixels become white.

`pixels` is premultiplied RGBA, 8 bits for each channel. `rect` is in the
viewer's pixels. The function does not send the part of `rect` that is
outside the screen.

Resolves to `true` when the tablet has drawn the image, or when no part of
`rect` is on the screen. Resolves to `false` when there is no link or when
the link drops. In that case, send the image again later. You can call it
from event handlers and callbacks.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `link` | `Pick`\<[`Link`](link.md#link), `"status"` \| `"sendImage"`\> |
| `pixels` | [`Pixels`](pixels.md#pixels) |
| `rect` | [`Rect`](protocol.md#rect) |
| `options?` | [`SendOptions`](#sendoptions) |

#### Returns

`Promise`\<`boolean`\>

***

### sendTexture()

```ts
function sendTexture(
   link: Pick<Link, "status" | "sendImage">, 
   texture: TextureId, 
   rect: Rect, 
   options?: SendOptions
): Promise<boolean>;
```

Sends a texture to `rect` on the tablet's screen, for example a video frame.
It sends the texture as it is at the call. For the other rules, see
[sendPixels](#sendpixels).

For video, wait for the result before you send the next frame. If the
texture is larger than `rect`, create it with `mipmap: true` for a smoother
image.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `link` | `Pick`\<[`Link`](link.md#link), `"status"` \| `"sendImage"`\> |
| `texture` | `TextureId` |
| `rect` | [`Rect`](protocol.md#rect) |
| `options?` | [`SendOptions`](#sendoptions) |

#### Returns

`Promise`\<`boolean`\>

***

### spawnSsh()

```ts
function spawnSsh(options: SshOptionsFor): Spawn;
```

Starts sessions with `flux:ssh`, the SSH client of the SolidRT runtime. The
app does not need an `ssh` program, so it can also connect on iOS and
Android. Give the result to [createTabletLink](#createtabletlink) as `spawn`.

`~/.ssh/config` has no effect. A host is `user@address` or `address`. The
default user is `root`.

Give a function to read the options at each connection, for example from
files.

If you call the result yourself, read `stdout` and `stderr` to the end.
`status()` waits for that.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`SshOptionsFor`](#sshoptionsfor) |

#### Returns

[`Spawn`](link.md#spawn)

***

### findWifi()

```ts
function findWifi(ssh: SshOptionsFor, __namedParameters?: WifiOptions): Promise<Wifi>;
```

Asks the tablet on the USB cable for its WiFi address, and logs in at that
address as a test. `ssh` is the same as for [spawnSsh](#spawnssh).

To connect by WiFi, add `root@<address>` to the `hosts` of the link. The
router can give the tablet a different address later: call this function
again when the link is connected by USB.

Rejects with an `SshError` of `flux:ssh` if the tablet does not answer by
USB. An app that cannot use WiFi is not an error: the result gives the
reason.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `ssh` | [`SshOptionsFor`](#sshoptionsfor) |
| `__namedParameters?` | [`WifiOptions`](#wifioptions) |

#### Returns

`Promise`\<[`Wifi`](#wifi)\>

## Classes

### SetupError

What goes wrong on the tablet during the setup or an update. The errors of
the connection and the login are an `SshError` of `flux:ssh`.

| `code` | Meaning |
|---|---|
| `"pair"` | The tablet did not take the key of the app. |
| `"copy"` | The tablet did not take the files of the server, for example because its storage is full. It keeps the server that it had. |
| `"start"` | The new server is on the tablet, but the link did not connect to it. |

#### Extends

- `Error`

#### Constructors

##### Constructor

```ts
new SetupError(code: "start" | "pair" | "copy", message: string): SetupError;
```

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `code` | `"start"` \| `"pair"` \| `"copy"` |
| `message` | `string` |

###### Returns

[`SetupError`](#setuperror)

###### Overrides

`Error.constructor`

#### Methods

##### isError()

```ts
static isError(error: unknown): error is Error;
```

Indicates whether the argument provided is a built-in Error instance or not.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `error` | `unknown` |

###### Returns

`error is Error`

###### Inherited from

`Error.isError`

#### Properties

| Property | Modifier | Type | Inherited from |
| ------ | ------ | ------ | ------ |
| <a id="property-code"></a> `code` | `readonly` | `"start"` \| `"pair"` \| `"copy"` | - |
| <a id="property-cause"></a> `cause?` | `public` | `unknown` | `Error.cause` |
| <a id="property-name"></a> `name` | `public` | `string` | `Error.name` |
| <a id="property-message"></a> `message` | `public` | `string` | `Error.message` |
| <a id="property-stack"></a> `stack?` | `public` | `string` | `Error.stack` |

## Variables

### SERVER\_VERSION

```ts
const SERVER_VERSION: string = version;
```

The version of the server in this package, which [installServer](#installserver)
installs. To compare it with the server on the tablet, use
[serverState](#serverstate).

## References

### USB\_HOST

Re-exports [USB_HOST](link.md#usb_host)

***

### InkArea

Re-exports [InkArea](link.md#inkarea)

***

### Link

Re-exports [Link](link.md#link)

***

### LinkOptions

Re-exports [LinkOptions](link.md#linkoptions)

***

### LinkStatus

Re-exports [LinkStatus](link.md#linkstatus)

***

### ServerProcess

Re-exports [ServerProcess](link.md#serverprocess)

***

### Spawn

Re-exports [Spawn](link.md#spawn)

***

### SpawnTarget

Re-exports [SpawnTarget](link.md#spawntarget)

## Type Aliases

### CaptureSize

```ts
type CaptureSize = {
  width: number;
  height: number;
};
```

The size of the image that [createPageCapture](#createpagecapture) makes, in pixels.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-width"></a> `width` | `number` |
| <a id="property-height"></a> `height` | `number` |

***

### PageCapture

```ts
type PageCapture = ReturnType<typeof createPageCapture>;
```

The capture that [createPageCapture](#createpagecapture) makes.

***

### GrayLayout

```ts
type GrayLayout = "packed" | "plain";
```

How a texture holds the gray pixels.

`"packed"` has four gray pixels in each texel, for [sendGrayTexture](#sendgraytexture).
`"plain"` has one gray pixel in each texel, for display.

***

### GrayView

```ts
type GrayView = {
  orientation: Orientation;
  height: number;
};
```

How the viewer sees the tablet, for [grayParams](#grayparams).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-orientation"></a> `orientation` | [`Orientation`](orientation.md#orientation) | How the viewer holds the tablet. |
| <a id="property-height-1"></a> `height` | `number` | The height of the tablet's screen in its own pixels. |

***

### TabletInk

```ts
type TabletInk = ReturnType<typeof createTabletInk>;
```

The strokes that [createTabletInk](#createtabletink) keeps.

***

### TabletInputOptions

```ts
type TabletInputOptions<Id extends string> = {
  link: Pick<Link, "setInk" | "onHello" | "onPen" | "onTouch">;
  width: number;
  height: number;
  orientation?:   | Orientation
     | (() => Orientation);
  targets:   | Target<Id>[]
     | (() => Target<Id>[]);
  inkArea?: Rect[] | (() => Rect[]);
  slop?: number;
  onTap: (id: Id) => void;
};
```

The options of [createTabletInput](#createtabletinput).

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id"></a> `Id` *extends* `string` |

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-link"></a> `link` | `Pick`\<[`Link`](link.md#link), `"setInk"` \| `"onHello"` \| `"onPen"` \| `"onTouch"`\> | The link that gives the input: a `TabletLink` or a plain `Link`. |
| <a id="property-width-1"></a> `width` | `number` | The width of the tablet's screen in its own pixels. |
| <a id="property-height-2"></a> `height` | `number` | The height of the tablet's screen in its own pixels. |
| <a id="property-orientation-1"></a> `orientation?` | \| [`Orientation`](orientation.md#orientation) \| (() => [`Orientation`](orientation.md#orientation)) | How the viewer holds the tablet. Use the same value as for the mirror. The default is `"portrait"`. If you give a function, the input follows its signals. |
| <a id="property-targets"></a> `targets` | \| [`Target`](targets.md#target)\<`Id`\>[] \| (() => [`Target`](targets.md#target)\<`Id`\>[]) | The buttons of the page, in the viewer's pixels. If you give a function, the input follows its signals. When the targets change, the ink area changes also. |
| <a id="property-inkarea"></a> `inkArea?` | [`Rect`](protocol.md#rect)[] \| (() => [`Rect`](protocol.md#rect)[]) | The parts of the page where the pen makes ink, in the viewer's pixels. The default is the full page. A stroke that starts outside them is not ink, but it can tap a target. The server does not draw ink outside them or on the targets. If you give a function, the input follows its signals. |
| <a id="property-slop"></a> `slop?` | `number` | The distance around a target at which a finger still taps it, in pixels. The default is 24. A finger is less accurate than the pen, so the pen has no slop. If a finger is on one target and in the slop of a different target, it taps the target that it is on. |
| <a id="property-ontap"></a> `onTap` | (`id`: `Id`) => `void` | Gets the `id` of each target that the pen or a finger taps. |

***

### TabletInput

```ts
type TabletInput = ReturnType<typeof createTabletInput>;
```

The input that [createTabletInput](#createtabletinput) makes.

***

### InstallOptions

```ts
type InstallOptions = {
  remoteCommand?: string;
  signal?: AbortSignal;
};
```

The options of [installServer](#installserver).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-remotecommand"></a> `remoteCommand?` | `string` | The path of the launcher on the tablet, the same as the `remoteCommand` of the link. It must be an absolute path in a directory, without spaces and quotes. The server goes in the same directory. The default is `REMOTE_RUN` of `remlink/link`. |
| <a id="property-signal"></a> `signal?` | `AbortSignal` | Stops the installation. The promise then rejects with the reason of the signal. |

***

### UpdateOptions

```ts
type UpdateOptions = Pick<InstallOptions, "signal">;
```

The options of [updateServer](#updateserver).

***

### TabletLinkOptions

```ts
type TabletLinkOptions = Omit<LinkOptions, "spawn"> & {
  spawn?: Spawn;
};
```

The options of [createTabletLink](#createtabletlink).

#### Type Declaration

| Name | Type | Description |
| ------ | ------ | ------ |
| `spawn?` | [`Spawn`](link.md#spawn) | Starts a session. The default is [spawnSshProgram](#spawnsshprogram). On iOS and Android, use [spawnSsh](#spawnssh). In tests, use the `spawn` of `fakeServer()`. |

***

### TabletLink

```ts
type TabletLink = ReturnType<typeof createTabletLink>;
```

The link that [createTabletLink](#createtabletlink) makes.

***

### TabletMirrorOptions

```ts
type TabletMirrorOptions = {
  link: Pick<Link, "isConnected" | "sendImage"> & {
     hellos?: () => number;
  };
  width: number;
  height: number;
  orientation?:   | Orientation
     | (() => Orientation);
  region?: Rect | (() => Rect);
  waveform?: Waveform;
  pushOnHello?: boolean;
  ink?: Pick<TabletInk, "finished" | "strokeArea">;
  onError?: (error: Error) => void;
};
```

The options of [createTabletMirror](#createtabletmirror).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-link-1"></a> `link` | `Pick`\<[`Link`](link.md#link), `"isConnected"` \| `"sendImage"`\> & \{ `hellos?`: () => `number`; \} | The link to the tablet: a `TabletLink` or a plain `Link`. A plain `Link` has no `hellos`, so the mirror does not see new connections. Your app must then push `"all"` after each connection. |
| <a id="property-width-2"></a> `width` | `number` | The width of the tablet's screen in its own pixels. |
| <a id="property-height-3"></a> `height` | `number` | The height of the tablet's screen in its own pixels. |
| <a id="property-orientation-2"></a> `orientation?` | \| [`Orientation`](orientation.md#orientation) \| (() => [`Orientation`](orientation.md#orientation)) | How the viewer holds the tablet. The default is `"portrait"`. The page has the size `viewerSize(orientation, width, height)`, and `requestPush` takes rectangles in those pixels. If you give a function, the mirror follows its signals. When the orientation changes, push `"all"`. |
| <a id="property-region"></a> `region?` | [`Rect`](protocol.md#rect) \| (() => [`Rect`](protocol.md#rect)) | The part of the screen that the mirror uses, in the viewer's pixels. The default is the full screen. The mirror does not send pixels outside the region. The page still has the size of the full screen, but only the part in the region is visible. If you give a function, the mirror follows its signals. When the region changes, push `"all"`. |
| <a id="property-waveform"></a> `waveform?` | [`Waveform`](protocol.md#waveform-1) | How the tablet refreshes a push. The default is `WAVEFORM.AUTO`, in grays. `WAVEFORM.MONO` is fast, but shows only black and white. Use it for a page that has no grays. |
| <a id="property-pushonhello"></a> `pushOnHello?` | `boolean` | Pushes `"all"` after each connection, and at the mount if the link is already up. The default is `true`. It needs a link with `hellos`. Set it to `false` if your app must draw something else first. |
| <a id="property-ink"></a> `ink?` | `Pick`\<[`TabletInk`](#tabletink), `"finished"` \| `"strokeArea"`\> | The ink on the page, from `createTabletInput` or `createTabletInk`. An area where a stroke is in progress then waits until the pen lifts, so a push does not remove a part of the stroke. The mirror also pushes the area of a stroke again, if the stroke came during a push. The ink must be in the viewer's pixels. Without this option, your app must do this itself. It needs a server with `proto` 4 or later. An older server can send a pen sample too late, and a push can then remove a part of a stroke. |
| <a id="property-onerror"></a> `onError?` | (`error`: `Error`) => `void` | Gets the error when a push fails, for example because the GPU cannot read the page. The mirror keeps the area for the next push. The default writes the error to the console. A link that drops is not an error. |

***

### TabletMirror

```ts
type TabletMirror = ReturnType<typeof createTabletMirror>;
```

The mirror that [createTabletMirror](#createtabletmirror) makes.

***

### Pairing

```ts
type Pairing = {
  privateKey: string;
  hostKey: {
     type: string;
     fingerprint: string;
  };
};
```

What an app must store to log in on its tablet. It is plain JSON.

It contains a private key, which gives full access to the tablet. Keep it in
a file that only the user can read: `write(..., { private: true })` of
`flux:fs`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-privatekey"></a> `privateKey` | `string` | The private key of the app. The tablet has the public key. |
| <a id="property-hostkey"></a> `hostKey` | \{ `type`: `string`; `fingerprint`: `string`; \} | The key of the tablet. The app connects only to a tablet with this key. |
| `hostKey.type` | `string` | - |
| `hostKey.fingerprint` | `string` | - |

***

### PairOptions

```ts
type PairOptions = {
  password: string;
  comment?: string;
  pairing?: Pairing;
  host?: string;
  hostKey?: SshOptions["hostKey"];
  port?: number;
  signal?: AbortSignal;
};
```

The options of [pairTablet](#pairtablet).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-password"></a> `password` | `string` | The password of the tablet. The tablet shows it in its settings. |
| <a id="property-comment"></a> `comment?` | `string` | A name for the key, for example the name of the app: one line of text. It goes in the list of keys on the tablet. |
| <a id="property-pairing"></a> `pairing?` | [`Pairing`](#pairing) | The pairing that the app has already. The tablet then gets the same key again, so it has no old keys of the app. The key of the tablet can be different: a tablet has a new one after a factory reset. |
| <a id="property-host"></a> `host?` | `string` | The tablet, as `user@address`. The default is `USB_HOST`. With a different host, you must also give `hostKey`. |
| <a id="property-hostkey-1"></a> `hostKey?` | [`SshOptions`](#sshoptions)\[`"hostKey"`\] | The check of the tablet's key, before the password goes to the tablet. For `USB_HOST`, the default accepts each key. Without the USB cable, a different device on the network can have that address, and it then gets the password. Thus tell the user to connect the cable first. On a network, a different device can answer: show the fingerprint to the user, and return `true` if the user accepts it. |
| <a id="property-port"></a> `port?` | `number` | The SSH port. The default is 22. |
| <a id="property-signal-1"></a> `signal?` | `AbortSignal` | Stops the pairing. The promise then rejects with the reason of the signal. |

***

### SendOptions

```ts
type SendOptions = {
  orientation?: Orientation;
  waveform?: Waveform;
};
```

The options of [sendPixels](#sendpixels) and [sendTexture](#sendtexture).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-orientation-3"></a> `orientation?` | [`Orientation`](orientation.md#orientation) | How the viewer holds the tablet. The default is `"portrait"`. |
| <a id="property-waveform-1"></a> `waveform?` | [`Waveform`](protocol.md#waveform-1) | How the tablet refreshes the area. The default is `WAVEFORM.AUTO`, in grays. For video, use `WAVEFORM.ANIMATION`, which is fast but shows only black and white. |

***

### SshOptions

```ts
type SshOptions = {
  auth: Auth | Auth[];
  hostKey:   | HostKeyPin
     | HostKeyPin[]
     | ((key: HostKey) => boolean | Promise<boolean>);
  port?: number;
  timeoutMs?: number;
  algorithms?: Partial<AlgorithmLists>;
};
```

The options of [spawnSsh](#spawnssh).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-auth"></a> `auth` | `Auth` \| `Auth`[] | How the app logs in: usually `{ privateKey }`, with the text of the key. |
| <a id="property-hostkey-2"></a> `hostKey` | \| `HostKeyPin` \| `HostKeyPin`[] \| ((`key`: `HostKey`) => `boolean` \| `Promise`\<`boolean`\>) | The host key of the tablet, as `session.hostKey` of `flux:ssh` gives it. A function gets the key and returns `true` to accept it. The link calls the function at each connection, so use it only for a check that needs no user. |
| <a id="property-port-1"></a> `port?` | `number` | The SSH port. The default is 22. |
| <a id="property-timeoutms"></a> `timeoutMs?` | `number` | The time for the connection and the login, in ms. The default is 5000. |
| <a id="property-algorithms"></a> `algorithms?` | `Partial`\<`AlgorithmLists`\> | The algorithms to offer. The default is `defaultAlgorithms` of `flux:ssh`. |

***

### SshOptionsFor

```ts
type SshOptionsFor = 
  | SshOptions
  | ((host: string) => SshOptions | Promise<SshOptions>);
```

The options for a host, or a function that gives them, for example from
files. The link calls the function at each connection, so do not wait for
the user in it.

***

### Wifi

```ts
type Wifi = 
  | {
  address: string;
}
  | {
  address: null;
  reason: "no-wifi" | "unreachable" | "not-allowed";
};
```

The result of [findWifi](#findwifi): the address of the tablet, or why the app
cannot use WiFi.

| `reason` | Meaning |
|---|---|
| `"no-wifi"` | The tablet is not connected to WiFi. |
| `"unreachable"` | The app cannot log in at the address. The two devices can be on different networks, or the network keeps its devices apart. The tablet can also refuse SSH over WiFi: use `turnOn`. |
| `"not-allowed"` | The tablet did not turn on SSH over WiFi. |

***

### WifiOptions

```ts
type WifiOptions = {
  turnOn?: boolean;
  host?: string;
  signal?: AbortSignal;
};
```

The options of [findWifi](#findwifi).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-turnon"></a> `turnOn?` | `boolean` | Turns on SSH over WiFi on the tablet first. The default is `false`. Newer versions of the tablet's software refuse SSH over WiFi until it is on. It stays on, so do this only if the user agrees. |
| <a id="property-host-1"></a> `host?` | `string` | Where to ask the tablet for its address. The default is `USB_HOST`. |
| <a id="property-signal-2"></a> `signal?` | `AbortSignal` | Stops the search. The promise then rejects with the reason of the signal. |
