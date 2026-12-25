# API reference

## Modules

| Module | Description |
| ------ | ------ |
| [link](link.md) | Connects to the tablet, gets the input and sends images. |
| [protocol](protocol.md) | The sample types, the constants, the gray conversion and the frame codecs. Most apps do not use the codecs, because `createLink` uses them. |
| [gray-zlib](gray-zlib.md) | Makes image data: gray, compressed with zlib. |
| [pixels](pixels.md) | Fits a page to the size of the screen. |
| [strokes](strokes.md) | Makes lines from pen samples, with the same width as the server's ink. |
| [touch](touch.md) | Removes the hand from the touch input. |
| [targets](targets.md) | Finds the taps on the buttons of a page. |
| [rect](rect.md) | Calculates with rectangles. |
| [orientation](orientation.md) | Converts between the tablet's portrait pixels and the pixels of the viewer. In all functions, `width` and `height` are the portrait size of the tablet. |
| [testing](testing.md) | Replaces the tablet in tests. |
| [solidrt](solidrt.md) | Connects a SolidRT app to the tablet. Call the `create...` functions in a component body. They stop when the component unmounts. |
