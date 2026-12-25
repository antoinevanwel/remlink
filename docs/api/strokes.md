# remlink/strokes

Makes lines from pen samples, with the same width as the server's ink.

## Functions

### inkWidth()

```ts
function inkWidth(pressure: number): number;
```

Returns the width of the server's ink in whole pixels, 2 to 6. The server
calculates it from `kInkMinWidth` and `kInkPressureWidth` in
`device/src/InkCanvas.h`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `pressure` | `number` |

#### Returns

`number`

***

### inkBox()

```ts
function inkBox(x: number, y: number): Rect;
```

Returns the area that the server's ink can change around a pen sample.

To find the area of a stroke, use `union` on the boxes of all its samples
that touch the screen. Then use `clip` from `remlink/rect` to round the area
to whole pixels.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `x` | `number` |
| `y` | `number` |

#### Returns

[`Rect`](protocol.md#rect)

## Classes

### StrokeBuilder

Makes chunks from pen samples.

#### Constructors

##### Constructor

```ts
new StrokeBuilder(): StrokeBuilder;
```

###### Returns

[`StrokeBuilder`](#strokebuilder)

#### Methods

##### push()

```ts
push(samples: PenSample[]): PenUpdate;
```

Takes the next samples. Returns what changed.

###### Parameters

| Parameter | Type |
| ------ | ------ |
| `samples` | [`PenSample`](protocol.md#pensample)[] |

###### Returns

[`PenUpdate`](#penupdate)

##### reset()

```ts
reset(): void;
```

Forgets the current stroke.

###### Returns

`void`

## Variables

### ERASER\_WIDTH

```ts
const ERASER_WIDTH: 24 = 24;
```

The width of the eraser, in pixels. It is the same as `kEraserWidth` in
`device/src/InkCanvas.h`.

***

### MAX\_INK\_REACH

```ts
const MAX_INK_REACH: number;
```

The maximum distance from a pen sample to its ink, in pixels. It is half the
width of the eraser, which makes the widest stroke.

To find the area of a line between two samples, take the smallest rectangle
around the samples. Make it larger by this distance on each side. Then round
it outward to whole pixels. You must round outward, because the ink can go
up to half a pixel further.

## Type Aliases

### Chunk

```ts
type Chunk = {
  points: number[];
  width: number;
  eraser: boolean;
};
```

A part of a stroke that has one width. A stroke can have many chunks, because the width changes with the pressure.

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-points"></a> `points` | `number`[] | The points of the line, as a flat list `[x0, y0, x1, y1, ...]`. They are in the pixels of the samples. |
| <a id="property-width"></a> `width` | `number` | The width of the line, in pixels. |
| <a id="property-eraser"></a> `eraser` | `boolean` | - |

***

### Hover

```ts
type Hover = {
  x: number;
  y: number;
  eraser: boolean;
};
```

The position of a pen that is near the screen but not on it.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-x"></a> `x` | `number` |
| <a id="property-y"></a> `y` | `number` |
| <a id="property-eraser-1"></a> `eraser` | `boolean` |

***

### PenUpdate

```ts
type PenUpdate = {
  finished: Chunk[];
  live: Chunk | null;
  hover: Hover | null;
};
```

The result of [StrokeBuilder.push](#push).

#### Properties

| Property | Type | Description |
| ------ | ------ | ------ |
| <a id="property-finished"></a> `finished` | [`Chunk`](#chunk)[] | The chunks that this batch completed, in drawing order. |
| <a id="property-live"></a> `live` | [`Chunk`](#chunk) \| `null` | The chunk in progress, or `null` when the pen is not on the screen. It is a new copy each time. |
| <a id="property-hover"></a> `hover` | [`Hover`](#hover) \| `null` | The hover position of the pen, or `null` when the pen is on the screen or not near it. |
