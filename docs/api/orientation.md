# remlink/orientation

Converts between the tablet's portrait pixels and the pixels of the viewer.
In all functions, `width` and `height` are the portrait size of the tablet.

## Functions

### viewerSize()

```ts
function viewerSize(
   o: Orientation, 
   width: number, 
   height: number
): {
  width: number;
  height: number;
};
```

Returns the size of the screen for the viewer.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `width` | `number` |
| `height` | `number` |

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

### toViewer()

```ts
function toViewer(
   o: Orientation, 
   x: number, 
   y: number, 
   width: number, 
   height: number
): [number, number];
```

Converts a position from the tablet's pixels to the viewer's pixels.

A position is a point, not the index of a pixel. (0, 0) is a corner of the
screen, not the center of a pixel. Thus the center of a pixel becomes the
center of the new pixel.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `x` | `number` |
| `y` | `number` |
| `width` | `number` |
| `height` | `number` |

#### Returns

\[`number`, `number`\]

***

### toTablet()

```ts
function toTablet(
   o: Orientation, 
   x: number, 
   y: number, 
   width: number, 
   height: number
): [number, number];
```

Converts a position from the viewer's pixels to the tablet's pixels. It is
the opposite of [toViewer](#toviewer).

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `x` | `number` |
| `y` | `number` |
| `width` | `number` |
| `height` | `number` |

#### Returns

\[`number`, `number`\]

***

### rectToViewer()

```ts
function rectToViewer(
   o: Orientation, 
   r: Rect, 
   width: number, 
   height: number
): Rect;
```

Converts a rectangle from the tablet's pixels to the viewer's pixels.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `r` | [`Rect`](protocol.md#rect) |
| `width` | `number` |
| `height` | `number` |

#### Returns

[`Rect`](protocol.md#rect)

***

### rectToTablet()

```ts
function rectToTablet(
   o: Orientation, 
   r: Rect, 
   width: number, 
   height: number
): Rect;
```

Converts a rectangle from the viewer's pixels to the tablet's pixels, for
example for `sendImage` or `setInk`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `r` | [`Rect`](protocol.md#rect) |
| `width` | `number` |
| `height` | `number` |

#### Returns

[`Rect`](protocol.md#rect)

***

### penToViewer()

```ts
function penToViewer(
   o: Orientation, 
   s: PenSample, 
   width: number, 
   height: number
): PenSample;
```

Converts a pen sample from the tablet's pixels to the viewer's pixels. It
turns the tilt with the position. The other fields do not change.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `s` | [`PenSample`](protocol.md#pensample) |
| `width` | `number` |
| `height` | `number` |

#### Returns

[`PenSample`](protocol.md#pensample)

***

### touchToViewer()

```ts
function touchToViewer(
   o: Orientation, 
   s: TouchSample, 
   width: number, 
   height: number
): TouchSample;
```

Converts a touch sample from the tablet's pixels to the viewer's pixels. The
other fields do not change.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `o` | [`Orientation`](#orientation) |
| `s` | [`TouchSample`](protocol.md#touchsample) |
| `width` | `number` |
| `height` | `number` |

#### Returns

[`TouchSample`](protocol.md#touchsample)

## Type Aliases

### Orientation

```ts
type Orientation = "portrait" | "landscape";
```

How the viewer holds the tablet.
