# remlink/testing

Replaces the tablet in tests.

## Functions

### fakeServer()

```ts
function fakeServer(options?: FakeServerOptions): {
  spawn: (target: SpawnTarget) => ServerProcess;
  sessions: FakeSession[];
  get session(): FakeSession | undefined;
  waitForSession(n: number): Promise<FakeSession>;
  pen: (samples: Partial<Omit<PenSample, "cancelled">>[]) => void;
  touch: (samples: Partial<Omit<TouchSample, "cancelled">>[]) => void;
  drop: () => void;
};
```

Makes a fake tablet. Give its `spawn` to `createLink`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `options?` | [`FakeServerOptions`](#fakeserveroptions) |

#### Returns

| Name | Type | Description |
| ------ | ------ | ------ |
| `spawn()` | (`target`: [`SpawnTarget`](link.md#spawntarget)) => [`ServerProcess`](link.md#serverprocess) | Starts a fake session. Give this function to `createLink`. |
| `sessions` | [`FakeSession`](#fakesession)[] | All sessions, in order. There is one for each connection attempt. |
| `get session` | [`FakeSession`](#fakesession) \| - | The newest session, or `undefined` if it does not run. |
| `waitForSession()` | (`n?`: `number`) => `Promise`\<[`FakeSession`](#fakesession)\> | Resolves to session number `n` when the link has started it. The first session is 1. |
| `pen()` | (`samples`: `Partial`\<`Omit`\<[`PenSample`](protocol.md#pensample), `"cancelled"`\>\>[]) => `void` | Sends pen samples in the newest session. |
| `touch()` | (`samples`: `Partial`\<`Omit`\<[`TouchSample`](protocol.md#touchsample), `"cancelled"`\>\>[]) => `void` | Sends touch samples in the newest session. |
| `drop()` | () => `void` | Ends the newest session, as a lost connection does. |

## References

### HostFrameDecoder

Re-exports [HostFrameDecoder](protocol.md#hostframedecoder)

***

### encodeAck

Re-exports [encodeAck](protocol.md#encodeack)

***

### encodeHello

Re-exports [encodeHello](protocol.md#encodehello)

***

### encodePen

Re-exports [encodePen](protocol.md#encodepen)

***

### encodePower

Re-exports [encodePower](protocol.md#encodepower)

***

### encodeTouch

Re-exports [encodeTouch](protocol.md#encodetouch)

***

### HostFrame

Re-exports [HostFrame](protocol.md#hostframe)

## Type Aliases

### FakeServerOptions

```ts
type FakeServerOptions = {
  hello?: Partial<Omit<Hello, "type">>;
  greet?: boolean;
  ackImages?: boolean;
  exitOnBye?: boolean;
  reachable?: (host: string) => boolean;
  installed?: boolean;
  clock?: () => number;
};
```

The options of [fakeServer](#fakeserver-1).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-hello"></a> `hello?` | `Partial`\<`Omit`\<[`Hello`](protocol.md#hello), `"type"`\>\> | The fields of HELLO. The defaults are the current `proto`, 1404 x 1872, firmware 3.29.1.0 and server "fake". |
| <a id="property-greet"></a> `greet?` | `boolean` | Sends HELLO at the start of a session. The default is `true`. If `false`, call `hello()` of the session. |
| <a id="property-ackimages"></a> `ackImages?` | `boolean` | Acknowledges each IMAGE immediately. The default is `true`. If `false`, call `ack()` of the session. |
| <a id="property-exitonbye"></a> `exitOnBye?` | `boolean` | Ends the session at BYE, as the server does. The default is `true`. If `false`, the session continues. |
| <a id="property-reachable"></a> `reachable?` | (`host`: `string`) => `boolean` | Tells if `host` answers. By default, all hosts answer. For a host that does not answer, the session writes a log line and exits with code 255, as `ssh` does. |
| <a id="property-installed"></a> `installed?` | `boolean` | Tells if the server is installed. The default is `true`. If `false`, the session writes a log line and exits with code 127. |
| <a id="property-clock"></a> `clock?` | () => `number` | The clock for the time `t` of the samples, in ms. Each session counts from its start. The default is `Date.now`. In `bun test`, that is the real time. In the SolidRT test harness, it is the time of the app. If you give a sample its own `t`, the sample keeps it. |

***

### PenInput

```ts
type PenInput = Partial<Omit<PenSample, "cancelled">>;
```

A pen sample to send. You can omit fields. By default, the pen hovers at 0,
0. If `touching` is `true`, the default pressure is 1.

***

### TouchInput

```ts
type TouchInput = Partial<Omit<TouchSample, "cancelled">>;
```

A touch sample to send. You can omit fields. By default, it is contact 0, down at 0, 0.

***

### FakeSession

```ts
type FakeSession = {
  target: SpawnTarget;
  proc: ServerProcess;
  received: HostFrame[];
  ended: boolean;
  error: Error | undefined;
  hello(fields?: Partial<Omit<Hello, "type">>): void;
  pen(samples: Partial<Omit<PenSample, "cancelled">>[]): void;
  touch(samples: Partial<Omit<TouchSample, "cancelled">>[]): void;
  ack(seq: number): void;
  powerButton(): void;
  send(bytes: Uint8Array): void;
  log(text: string): void;
  exit(code?: number | null): void;
  until(predicate: (received: HostFrame[]) => boolean): Promise<void>;
  waitForFrames(n: number): Promise<HostFrame[]>;
};
```

One session of a fake tablet.

#### Methods

##### hello()

```ts
hello(fields?: Partial<Omit<Hello, "type">>): void;
```

Sends HELLO. `fields` replace the default fields.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `fields?` | `Partial`\<`Omit`\<[`Hello`](protocol.md#hello), `"type"`\>\> |

###### Returns

`void`

##### pen()

```ts
pen(samples: Partial<Omit<PenSample, "cancelled">>[]): void;
```

Sends pen samples to your app.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | `Partial`\<`Omit`\<[`PenSample`](protocol.md#pensample), `"cancelled"`\>\>[] |

###### Returns

`void`

##### touch()

```ts
touch(samples: Partial<Omit<TouchSample, "cancelled">>[]): void;
```

Sends touch samples to your app.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | `Partial`\<`Omit`\<[`TouchSample`](protocol.md#touchsample), `"cancelled"`\>\>[] |

###### Returns

`void`

##### ack()

```ts
ack(seq: number): void;
```

Acknowledges an image: the tablet has drawn it.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `seq` | `number` |

###### Returns

`void`

##### powerButton()

```ts
powerButton(): void;
```

Presses the power button of the tablet: sends POWER and ends the session, as
the server does.

###### Returns

`void`

##### send()

```ts
send(bytes: Uint8Array): void;
```

Writes bytes to the stdout of the session.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `bytes` | `Uint8Array` |

###### Returns

`void`

##### log()

```ts
log(text: string): void;
```

Writes text to the stderr of the session. `ssh`, the launcher and the
server write their logs there.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `text` | `string` |

###### Returns

`void`

##### exit()

```ts
exit(code?: number | null): void;
```

Ends the session. The default code is 255, a lost connection.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `code?` | `number` \| `null` |

###### Returns

`void`

##### until()

```ts
until(predicate: (received: HostFrame[]) => boolean): Promise<void>;
```

Resolves when `predicate(received)` is true. Rejects if your app sends
data that is not correct.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `predicate` | (`received`: [`HostFrame`](protocol.md#hostframe)[]) => `boolean` |

###### Returns

`Promise`\<`void`\>

##### waitForFrames()

```ts
waitForFrames(n: number): Promise<HostFrame[]>;
```

Resolves when your app has sent `n` frames in this session.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `n` | `number` |

###### Returns

`Promise`\<[`HostFrame`](protocol.md#hostframe)[]\>

#### Properties

| Property | Modifier | Type | Description |
| ------ | ------ | ------ | ------ |
| <a id="property-target"></a> `target` | `public` | [`SpawnTarget`](link.md#spawntarget) | What the link asked `spawn` to start. |
| <a id="property-proc"></a> `proc` | `public` | [`ServerProcess`](link.md#serverprocess) | The process that `spawn` returned to the link. |
| <a id="property-received"></a> `received` | `public` | [`HostFrame`](protocol.md#hostframe)[] | All frames from your app, in order. |
| <a id="property-ended"></a> `ended` | `readonly` | `boolean` | Tells if the session ended. It is also `true` if the session did not start, because the host did not answer or the server is not installed. |
| <a id="property-error"></a> `error` | `readonly` | `Error` \| - | The error that ended the session, if your app sent data that is not correct. |

***

### FakeServer

```ts
type FakeServer = ReturnType<typeof fakeServer>;
```

A fake tablet. [fakeServer](#fakeserver-1) makes it and shows its members.
