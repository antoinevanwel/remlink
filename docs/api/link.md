# remlink/link

Connects to the tablet, gets the input and sends images.

## Functions

### createLink()

```ts
function createLink(options: LinkOptions): {
  status: () => LinkStatus;
  isConnected: () => boolean;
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
};
```

Makes a link to the tablet. The link does not connect until you call
`connect()`. Each `on...` method returns a function that removes the listener.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options` | [`LinkOptions`](#linkoptions) |

#### Returns

| Name | Type | Description |
| ------ | ------ | ------ |
| `status()` | () => [`LinkStatus`](#linkstatus) | Returns the current status. |
| `isConnected()` | () => `boolean` | Tells if the state is `connected`. |
| `onStatus()` | (`fn`: (`status`: [`LinkStatus`](#linkstatus)) => `void`) => () => `boolean` | Calls `fn` with each new status. |
| `onPen()` | (`fn`: (`samples`: [`PenSample`](protocol.md#pensample)[]) => `void`) => () => `boolean` | Calls `fn` with each batch of pen samples. If the session ends while the pen is on or near the screen, `fn` gets one more sample. That sample has `cancelled` set, and `touching` and `inRange` are `false`. Thus each stroke has an end. |
| `onTouch()` | (`fn`: (`samples`: [`TouchSample`](protocol.md#touchsample)[]) => `void`) => () => `boolean` | Calls `fn` with each batch of touch samples. A hand that rests on the screen also gives samples. Use `PalmFilter` to remove them. If the session ends while a contact is down, the contact gets a last sample with `cancelled` set. The finger did not lift, so this is not a tap. |
| `onHello()` | (`fn`: (`hello`: [`Hello`](protocol.md#hello)) => `void`) => () => `boolean` | Calls `fn` after each connection. The screen is then blank, so send the page here. |
| `connect()` | () => `void` | Connects. If the link drops, it connects again until you stop it, or until the user presses the power button of the tablet. After `dispose()`, it does nothing. |
| `disconnect()` | () => `void` | Tells the server to quit. The tablet's own UI comes back. If `ssh` does not stop, the link kills it. |
| `dispose()` | () => `void` | Kills the session immediately. It does not tell the server to quit first. Use it for teardown: the link does not connect again. |
| `setInk()` | (`area`: [`InkArea`](#inkarea)) => `void` | Sets where the server draws the ink: on the full screen (`true`, the default), nowhere (`false`), or only in a list of rectangles. With rectangles, the server draws a stroke only if it starts in a rectangle. It draws only the parts that stay in the rectangles. `onPen` always gets all samples. You can call this at any time. The link keeps the setting and sends it to each server. A server with a `proto` before 3 does not know rectangles, and draws on the full screen. |
| `clear()` | (`waveform?`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Makes the screen white. Resolves to `true` when the command is sent, because the server does not acknowledge it. Resolves to `false` when there is no link. |
| `sendImage()` | (`rect`: [`Rect`](protocol.md#rect), `data`: `Uint8Array`, `encoding`: [`Encoding`](protocol.md#encoding-1), `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Sends an image to `rect`. Only that rectangle changes. `data` is 8-bit gray, one byte for each pixel: 0 is black, 255 is white. `encoding` tells how `data` is compressed. Resolves to `true` when the tablet has drawn the image. Resolves to `false` when there is no link or when the link drops first. In that case, send the area again later. The tablet can have drawn the image also when the result is `false`, because the answer can get lost. The promise never rejects. |
| `sendPage()` | (`zlibGray`: `Uint8Array`, `width`: `number`, `height`: `number`, `waveform`: [`Waveform`](protocol.md#waveform-1)) => `Promise`\<`boolean`\> | Sends an image to the full screen. `zlibGray` is gray, compressed with zlib. Resolves to the same values as `sendImage`. |

## Variables

### USB\_HOST

```ts
const USB_HOST: "root@10.11.99.1" = "root@10.11.99.1";
```

The USB address of each reMarkable, for the `root` user.

***

### REMOTE\_RUN

```ts
const REMOTE_RUN: string;
```

The path of the launcher on the tablet. It is the default of `remoteCommand`.

Each version of remlink has a folder of its own. Thus an app always starts the
server that it was built with, also when a different app on the same tablet
uses a different version.

## Interfaces

### ServerProcess

The process of a session, usually `ssh`.

#### Methods

##### kill()

```ts
kill(): void;
```

Stops the process immediately.

###### Returns

`void`

##### status()

```ts
status(): Promise<{
  code: number | null;
  signal?: string | null;
}>;
```

Resolves when the process stops.

###### Returns

`Promise`\<\{
  `code`: `number` \| `null`;
  `signal?`: `string` \| `null`;
\}\>

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-stdin"></a> `stdin` | `WritableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\> | Goes to the server: the frames of the computer. |
| <a id="property-stdout"></a> `stdout` | `ReadableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\> | Comes from the server: only frames. |
| <a id="property-stderr"></a> `stderr` | `ReadableStream`\<`Uint8Array`\<`ArrayBufferLike`\>\> | Comes from `ssh`, the launcher and the server: log lines. |

## Type Aliases

### SpawnTarget

```ts
type SpawnTarget = {
  host: string;
  command: string;
  sshArgs: string[];
};
```

What [Spawn](#spawn) must start: `command` on `host`.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-host"></a> `host` | `string` | The SSH destination. It is one of the `hosts` of the link. |
| <a id="property-command"></a> `command` | `string` | The path of the launcher on the tablet. It is the `remoteCommand` of the link. |
| <a id="property-sshargs"></a> `sshArgs` | `string`[] | The arguments for `ssh`: the options, then `host`, then `command`. |

***

### Spawn

```ts
type Spawn = (target: SpawnTarget) => ServerProcess;
```

Starts a session on the tablet, usually with `ssh ...target.sshArgs`. It can
throw an error, for example when `ssh` is not installed. The link then uses
the message as the error of that host.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `target` | [`SpawnTarget`](#spawntarget) |

#### Returns

[`ServerProcess`](#serverprocess)

***

### LinkStatus

```ts
type LinkStatus = 
  | {
  state: "idle";
  reason?: "power-button";
}
  | {
  state: "connecting";
  host: string;
}
  | {
  state: "installing";
  host: string;
}
  | {
  state: "connected";
  host: string;
  hello: Hello;
}
  | {
  state: "error";
  message: string;
  code?: "not-installed";
};
```

The status of a link. In the `error` state, the link tries again after 3 s.

`installing` occurs only with the option `install` of the link. The `code`
`"not-installed"` tells that a tablet answered, but does not have the server
of this version. Other errors have no code.

In the `idle` state, the link does not connect until you call `connect()`. The
`reason` `"power-button"` tells that the user ended the session with the power
button of the tablet.

***

### LinkOptions

```ts
type LinkOptions = {
  hosts: () => string[];
  spawn: Spawn;
  remoteCommand?: string;
  log?: (line: string) => void;
  install?: (host: string, signal: AbortSignal) => Promise<void>;
  installHint?: string;
};
```

The options of [createLink](#createlink).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-hosts"></a> `hosts` | () => `string`[] | Returns the SSH destinations. The link tries them in order at each connection. |
| <a id="property-spawn"></a> `spawn` | [`Spawn`](#spawn) | Starts a session on the tablet. |
| <a id="property-remotecommand"></a> `remoteCommand?` | `string` | The path of the launcher on the tablet. The default is [REMOTE\_RUN](#remote_run), where `device/deploy.sh` and `installServer` of `remlink/solidrt` put it. |
| <a id="property-log"></a> `log?` | (`line`: `string`) => `void` | Gets the log lines of the server. The default is `console.log`. |
| <a id="property-install"></a> `install?` | (`host`: `string`, `signal`: `AbortSignal`) => `Promise`\<`void`\> | Installs the server on `host`, if the tablet does not have it. The link then connects. In a SolidRT app, use `installServer` of `remlink/solidrt`. The link calls this one time for each host after `connect()`, and again only after a connection. If the promise rejects, the link shows the message in its status. `disconnect()` and `dispose()` abort `signal`. |
| <a id="property-installhint"></a> `installHint?` | `string` | Tells your user how to install the server, for example "run `myapp tablet-setup`". The link adds it to the error when the tablet has no server. |

***

### InkArea

```ts
type InkArea = boolean | Rect[];
```

Where the server draws the ink: on the full screen (`true`), nowhere
(`false`), or only in these rectangles.

***

### Link

```ts
type Link = ReturnType<typeof createLink>;
```

A link to the tablet. [createLink](#createlink) makes it and shows its members.
