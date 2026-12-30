# remlink wire protocol (version 5)

This protocol connects an app on the computer to `remlink-server` on the
tablet. It uses the stdin and stdout of one SSH session:

```sh
ssh root@10.11.99.1 /home/root/remlink/<version>/run.sh
```

The server writes only frames to stdout. It writes its logs to stderr.

## Frames

All integers are little-endian. Each frame has this format:

| Field | Type | Description |
|---|---|---|
| `len` | u32 | The number of bytes after this field: the type and the payload. The maximum is 16 MiB. |
| `type` | u8 | The type of the frame. |
| payload | `len` - 1 bytes | The content of the frame. |

These are the frame types:

| Type | Name | Direction | Description |
|---|---|---|---|
| `0x01` | [HELLO](#0x01-hello) | server to computer | The session started. |
| `0x02` | [PEN](#0x02-pen) | server to computer | A batch of pen samples. |
| `0x03` | [ACK](#0x03-ack) | server to computer | The server processed an image. |
| `0x04` | [TOUCH](#0x04-touch) | server to computer | A batch of touch samples. |
| `0x05` | [POWER](#0x05-power) | server to computer | The user pressed the power button. |
| `0x81` | [IMAGE](#0x81-image) | computer to server | Replace a rectangle of the screen. |
| `0x82` | [CLEAR](#0x82-clear) | computer to server | Make the screen white. |
| `0x83` | [SET_INK](#0x83-set_ink) | computer to server | Set where the server draws ink. |
| `0x84` | [BYE](#0x84-bye) | computer to server | Quit. |
| `0x85` | [PING](#0x85-ping) | computer to server | The link is up. |

If you do not know the type of a frame, use `len` to skip the frame.

## Versions

Different versions can work together.

| Version | Change | With an older app or server |
|---|---|---|
| 2 | Added TOUCH. | An older app skips the frames. An older server does not send them. |
| 3 | Added the rectangles of SET_INK. | An older server ignores the rectangles. It draws ink on the full screen. |
| 4 | The server sends its pen samples before an ACK. | An older server can send a sample up to 8 ms after the ACK of an image that removed its ink. The app cannot know that the ink is gone. |
| 5 | Added POWER. | An older app skips the frame. It sees a lost connection and can connect again. An older server ignores the power button. |

## Server to computer

### 0x01 HELLO

The server sends this frame one time, at the start.

| Field | Type | Description |
|---|---|---|
| `magic` | 4 bytes | `RMKD` |
| `proto` | u8 | The protocol version: 5. |
| `width` | u16 | The width of the screen in pixels: 1404. |
| `height` | u16 | The height of the screen in pixels: 1872. |
| `fw` | u8 length, then bytes | The firmware version, for example `3.29.1.0`. |
| `server` | u8 length, then bytes | The server version, for example `0.1.0`. |

### 0x02 PEN

The payload is `count` (u16), then `count` samples. Each sample has 16 bytes:

| Field | Type | Description |
|---|---|---|
| `t` | u32 | Time in ms from the start of the server. It never goes back. |
| `x` | u16 | Screen x in 1/16 pixel, 0 to 1404 * 16. |
| `y` | u16 | Screen y in 1/16 pixel, 0 to 1872 * 16. |
| `pressure` | u16 | 0 to 4095. |
| `tiltX` | i16 | -9000 to 9000. |
| `tiltY` | i16 | -9000 to 9000. |
| `distance` | u8 | The hover distance, 0 to 255. |
| `flags` | u8 | Bit 0: touching. Bit 1: eraser. Bit 2: in range. Bit 3: side button. |

A stroke is a series of samples with the `touching` bit set. If the `in range`
bit is not set, the pen is not near the screen.

### 0x03 ACK

| Field | Type | Description |
|---|---|---|
| `seq` | u32 | The `seq` of the IMAGE. |

The server sent the image to the screen. Wait for the ACK before you send the
next image. This keeps the app at the speed of the screen.

From version 4, the server first sends the pen samples that it has. Thus, at the
ACK, the app knows all ink that the image can have removed.

The server sends an ACK for each IMAGE. If it cannot draw an image, it sends the
ACK immediately. This occurs in these cases:

- The rectangle is fully off the screen.
- The rectangle is empty.
- The decoded data does not have `w * h` bytes.

If the screen does not show the image in 1 s, the server also sends the ACK.

### 0x04 TOUCH

This frame is available from version 2. The payload is `count` (u16), then
`count` samples. There is one sample for each contact that changed. Each sample
has 12 bytes:

| Field | Type | Description |
|---|---|---|
| `t` | u32 | Time in ms from the start of the server. It is the same clock as in PEN. |
| `x` | u16 | Screen x in 1/16 pixel, 0 to 1404 * 16. |
| `y` | u16 | Screen y in 1/16 pixel, 0 to 1872 * 16. |
| `pressure` | u8 | 0 to 255. |
| `size` | u8 | The longer axis of the contact, 0 to 255, in units of the touchscreen. |
| `id` | u8 | Identifies the contact while it is down, 0 to 31. |
| `flags` | u8 | Bit 0: touching. |

A contact is a series of samples with the same `id`. In the last sample, the
`touching` bit is not set. That sample has the position of the lift, and its
`pressure` and `size` are 0. After the lift, a new contact can get the same
`id`.

A hand that rests on the screen is also a contact. The server does not remove
it. To find the hand, use the `in range` bit of the PEN samples.

### 0x05 POWER

This frame is available from version 5. The frame has no payload.

The user pressed the power button of the tablet and released it, to end the
session. The server then quits. Do not connect again until the user asks for it.

After the session, the button works as usual: the next press puts the tablet to
sleep.

### If the computer does not read

If more than 4 MiB of data waits, the server discards new PEN and TOUCH frames.
It does not discard ACK or POWER frames.

## Computer to server

### 0x81 IMAGE

Replaces a rectangle of the screen.

| Field | Type | Description |
|---|---|---|
| `seq` | u32 | A number for the image. The ACK contains the same number. |
| `x`, `y`, `w`, `h` | 4 x u16 | The rectangle in screen pixels. The server clips it to the screen. |
| `encoding` | u8 | 0: raw. 1: zlib (RFC 1950), as from `CompressionStream("deflate")`. |
| `waveform` | u8 | How the screen refreshes the rectangle. See the table below. |
| `data` | all other bytes | `w * h` bytes of 8-bit gray, row by row, in the given encoding. 0 is black, 255 is white. The maximum of `w * h` is 16 MiB. |

| `waveform` | Name | Description |
|---|---|---|
| 0 | auto | Refreshes in grays. |
| 1 | animation | Fast, in black and white only. |
| 2 | mono | Fast, in black and white only. |
| 3 | pen | Fast, in black and white only. |

The rectangle stays in the fast mode while new images come. About 1 s after the
last image, it goes back to grays. If the server started with
`REMLINK_PEN_STRATEGY=off`, it ignores `waveform` and refreshes all images in
grays.

### 0x82 CLEAR

Makes the screen white. The server does not send an ACK.

| Field | Type | Description |
|---|---|---|
| `waveform` | u8 | The same values as in IMAGE. |

### 0x83 SET_INK

Sets where the server draws the pen strokes. The server draws them itself, so
that there is no lag. This frame has no effect on the PEN samples: the server
always sends all of them.

| Field | Type | Description |
|---|---|---|
| `on` | u8 | 0: the server draws no ink. 1: the server draws ink. This is the default. |
| `count` | u16 | The number of rectangles. Optional, from version 3. |
| `x`, `y`, `w`, `h` | `count` times 4 x u16 | The rectangles in screen pixels. The server clips them to the screen. |

If `on` is 1 and there are no rectangles, the server draws on the full screen.
There are no rectangles if `count` is 0 or if the frame does not contain it.

If there are rectangles, these rules apply:

- The ink area is all the rectangles together.
- The server draws a stroke only if the stroke starts in the ink area.
- The server draws only the parts of the stroke that stay in the ink area.
- The server uses the fast pen refresh only where it draws.

### 0x84 BYE

The server quits, and `run.sh` brings the tablet's own UI back. The frame has no
payload.

### 0x85 PING

The computer sends this frame every 2 s. The frame has no payload.

After the first PING, the server expects more. If no PING comes for 10 s, the
server quits. This is necessary because the server does not always see the end
of a link. For example, stdin stays open when the WiFi connection is lost or
when the computer sleeps.

## End of a session

The server quits in these cases. Each time, `run.sh` brings the tablet's own UI
back.

- The server gets a BYE.
- The user presses the power button of the tablet.
- No PING comes for 10 s.
- Stdin closes, because the app quit or the link dropped.
- The server gets a signal to quit. For example, `run.sh` sends one to the server
  of the previous session.
