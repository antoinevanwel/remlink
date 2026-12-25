# remlink/pixels

Fits a page to the size of the screen.

## Functions

### fitPixels()

```ts
function fitPixels(
   img: Pixels, 
   width: number, 
   height: number
): Pixels;
```

Gives a premultiplied RGBA image the size `width` x `height`. It crops the
image, or adds opaque white.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `img` | [`Pixels`](#pixels) |
| `width` | `number` |
| `height` | `number` |

#### Returns

[`Pixels`](#pixels)

## Type Aliases

### Pixels

```ts
type Pixels = {
  width: number;
  height: number;
  data: Uint8Array;
};
```

An image in premultiplied RGBA, 8 bits for each channel.

#### Properties

| Property | Type |
| ------ | ------ |
| <a id="property-width"></a> `width` | `number` |
| <a id="property-height"></a> `height` | `number` |
| <a id="property-data"></a> `data` | `Uint8Array` |
