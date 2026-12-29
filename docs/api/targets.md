# remlink/targets

Finds the taps on the buttons of a page.

## Functions

### hitTarget()

```ts
function hitTarget<Id extends string>(
   targets: Target<Id>[], 
   x: number, 
   y: number
): Id | null;
```

Returns the `id` of the first target at a point, or `null`.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id-1"></a> `Id` *extends* `string` |

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `targets` | [`Target`](#target)\<`Id`\>[] |
| `x` | `number` |
| `y` | `number` |

#### Returns

`Id` \| `null`

***

### inkAreaWithout()

```ts
function inkAreaWithout(
   targets: Target<string>[], 
   width: number, 
   height: number, 
   margin?: number, 
   inkArea?: Rect[]
): Rect[];
```

Returns the screen without the targets, as rectangles for `setInk`. The
server then draws no ink on the targets. If there are no targets, the result
is the full screen. If the targets cover the full screen, the result is an
empty list, which means no ink.

The function first makes each target larger by `margin` and rounds it
outward to whole pixels. The margin is necessary because the server rounds
the pen position to a whole pixel, and `PenRouter` does not. With a margin
of 1, a tap on a target never leaves ink. A stroke that starts in the margin
is ink for the router, but the server does not draw it.

If you give `inkArea`, the result contains only that part of the screen. Give
the same area to `PenRouter`. The margin then also applies to the edges of
the ink area, but not to the edges of the screen.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `targets` | [`Target`](#target)\<`string`\>[] | - |
| `width` | `number` | - |
| `height` | `number` | - |
| `margin?` | `number` | `1` |
| `inkArea?` | [`Rect`](protocol.md#rect)[] | - |

#### Returns

[`Rect`](protocol.md#rect)[]

## Classes

### PenRouter

Divides the pen samples into ink and taps. It calls `targets` at each
pen-down and each lift, so the targets can change.

If you give `inkArea`, a stroke that starts outside its rectangles and not
on a target is not ink. The router calls it at each pen-down. The default is
the full screen.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id-3"></a> `Id` *extends* `string` |

#### Constructors

##### Constructor

```ts
new PenRouter<Id extends string>(targets: () => Target<Id>[], inkArea?: () => Rect[]): PenRouter<Id>;
```

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `targets` | () => [`Target`](#target)\<`Id`\>[] |
| `inkArea?` | () => [`Rect`](protocol.md#rect)[] |

###### Returns

[`PenRouter`](#penrouter)\<`Id`\>

#### Methods

##### push()

```ts
push(samples: PenSample[]): Routed<Id>;
```

Takes the next pen samples. Returns the ink and the taps.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`PenSample`](protocol.md#pensample)[] |

###### Returns

[`Routed`](#routed)\<`Id`\>

##### reset()

```ts
reset(): void;
```

Forgets the current input.

###### Returns

`void`

***

### TouchRouter

Finds the taps of fingers on the targets. A tap must start and end on the
same target. Fingers never make ink.

The router reports a tap at the lift, not at the start. The reason is that
the hand can touch the screen before the pen is near it. `PalmFilter`
cancels that contact only when the pen comes. A cancelled contact is not a
tap.

Give it only the samples that `PalmFilter` returns, from its `pen` method
and from its `touch` method. It calls `targets` at the start and at the lift
of each contact, so the targets can change.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id-4"></a> `Id` *extends* `string` |

#### Constructors

##### Constructor

```ts
new TouchRouter<Id extends string>(targets: () => Target<Id>[]): TouchRouter<Id>;
```

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `targets` | () => [`Target`](#target)\<`Id`\>[] |

###### Returns

[`TouchRouter`](#touchrouter)\<`Id`\>

#### Methods

##### push()

```ts
push(samples: TouchSample[]): Id[];
```

Takes the next touch samples. Returns the targets with a tap, in order.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`TouchSample`](protocol.md#touchsample)[] |

###### Returns

`Id`[]

##### reset()

```ts
reset(): void;
```

Forgets the current input.

###### Returns

`void`

## Type Aliases

### Target

```ts
type Target<Id extends string> = {
  id: Id;
  rect: Rect;
};
```

A button: a rectangle with an id.

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id"></a> `Id` *extends* `string` |

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-id"></a> `id` | `Id` |
| <a id="property-rect"></a> `rect` | [`Rect`](protocol.md#rect) |

***

### Routed

```ts
type Routed<Id> = {
  ink: PenSample[];
  taps: Id[];
  cancelled: number;
};
```

The result of [PenRouter.push](#push).

#### Type Parameters

| Type Parameter |
| ------ |
| <a id="type-parameter-id-2"></a> `Id` |

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-ink"></a> `ink` | [`PenSample`](protocol.md#pensample)[] | The ink and hover samples. Give them to `StrokeBuilder`. |
| <a id="property-taps"></a> `taps` | `Id`[] | The targets with a tap, in order. |
| <a id="property-cancelled"></a> `cancelled` | `number` | The number of strokes that started on a target but were not taps. The pen lifted at a different position, or the stroke was cancelled. If the server draws ink on that target, paint over the mark. |
