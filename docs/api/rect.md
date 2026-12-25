# remlink/rect

Calculates with rectangles.

## Functions

### inRect()

```ts
function inRect(
   r: Rect, 
   x: number, 
   y: number
): boolean;
```

Tells if the point is in `r`. The right and bottom edges are not part of `r`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `r` | [`Rect`](protocol.md#rect) |
| `x` | `number` |
| `y` | `number` |

#### Returns

`boolean`

***

### within()

```ts
function within(r: Rect, outer: Rect): boolean;
```

Tells if `r` is fully in `outer`. The edges can touch, so a rectangle is within itself.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `r` | [`Rect`](protocol.md#rect) |
| `outer` | [`Rect`](protocol.md#rect) |

#### Returns

`boolean`

***

### union()

```ts
function union(a: Rect | null, b: Rect | null): Rect | null;
```

Returns the smallest rectangle around `a` and `b`. `null` is an empty area.
Thus you can collect areas with `dirty = union(dirty, r)`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `a` | [`Rect`](protocol.md#rect) \| `null` |
| `b` | [`Rect`](protocol.md#rect) \| `null` |

#### Returns

[`Rect`](protocol.md#rect) \| `null`

***

### grow()

```ts
function grow(r: Rect, by: number): Rect;
```

Returns `r`, larger by `by` pixels on each side.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `r` | [`Rect`](protocol.md#rect) |
| `by` | `number` |

#### Returns

[`Rect`](protocol.md#rect)

***

### clip()

```ts
function clip(
   r: Rect, 
   width: number, 
   height: number
): Rect | null;
```

Returns the part of `r` that is on a `width` x `height` screen. It rounds
outward to whole pixels, so you can use the result for an image. Returns
`null` when no part of `r` is on the screen.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `r` | [`Rect`](protocol.md#rect) |
| `width` | `number` |
| `height` | `number` |

#### Returns

[`Rect`](protocol.md#rect) \| `null`

***

### subtract()

```ts
function subtract(r: Rect, holes: Rect[]): Rect[];
```

Returns `r` without the `holes`. The result is a list of rectangles that do
not overlap, from top to bottom. The list is empty when nothing is left.

The function cuts `r` into horizontal bands at the top and bottom edges of
the holes. It cuts each band into pieces between the holes. Then it merges
pieces that have the same left and right edges. Thus a page with buttons
gives only a few rectangles.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `r` | [`Rect`](protocol.md#rect) |
| `holes` | [`Rect`](protocol.md#rect)[] |

#### Returns

[`Rect`](protocol.md#rect)[]

## References

### Rect

Re-exports [Rect](protocol.md#rect)
