# remlink/gray-zlib

Makes image data: gray, compressed with zlib.

## Functions

### grayZlib()

```ts
function grayZlib(
   rgba: Uint8Array, 
   width: number, 
   height: number, 
   orientation?: boolean | Orientation
): Promise<Uint8Array<ArrayBufferLike>>;
```

Converts premultiplied RGBA (8 bits for each channel) to image data: 8-bit
gray, compressed with zlib (RFC 1950).

For `"landscape"`, give the pixels as the viewer sees them. The function
turns them to the tablet's portrait pixels. The image is then `height` x
`width`. For `orientation`, `true` is the same as `"landscape"`, and `false`
is the same as `"portrait"`.

For an app built with SolidRT, `remlink/solidrt` has faster alternatives that
use the GPU: `createTabletMirror`, and `grayShader` with `sendGrayTexture`.

#### Parameters

| Parameter | Type | Default value |
| ------ | ------ | ------ |
| `rgba` | `Uint8Array` | - |
| `width` | `number` | - |
| `height` | `number` | - |
| `orientation?` | `boolean` \| [`Orientation`](orientation.md#orientation) | `"portrait"` |

#### Returns

`Promise`\<`Uint8Array`\<`ArrayBufferLike`\>\>

***

### deflate()

```ts
function deflate(data: Uint8Array): Promise<Uint8Array<ArrayBufferLike>>;
```

Compresses `data` with zlib (RFC 1950). Use it for gray bytes that you
already have. Send the result with `ENCODING.ZLIB`.

#### Parameters

| Parameter | Type |
| ------ | ------ |
| `data` | `Uint8Array` |

#### Returns

`Promise`\<`Uint8Array`\<`ArrayBufferLike`\>\>
