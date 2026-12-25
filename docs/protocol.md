# remlink wire protocol (v3)

The protocol between a program on the PC and `remlink-server` (the reMarkable). It runs over the stdin and stdout of one SSH session:
`ssh root@10.11.99.1 /home/root/remlink/run.sh`. The server's stdout carries only frames, and its logs go to stderr.

All integers are little-endian. Every frame is:

```
u32 len      number of bytes after this field (type + payload), at most 16 MiB
u8  type
...payload   len - 1 bytes
```

Unknown frame types are skipped, using `len`. The versions work with each other:

- Version 2 added TOUCH. An older program skips the frames; an older server sends none.
- Version 3 added the rectangles of SET_INK. An older server ignores them and draws ink on the whole screen.

## Device -> PC

### 0x01 HELLO, sent once at startup
| field | type | notes |
|---|---|---|
| magic | 4 bytes | `RMKD` |
| proto | u8 | 3 |
| width | u16 | screen width in pixels (1404) |
| height | u16 | screen height in pixels (1872) |
| fw | u8 len + bytes | firmware version, e.g. `3.29.1.0` |
| server | u8 len + bytes | server version, e.g. `0.1.0` |

### 0x02 PEN, a batch of samples
`u16 count`, then `count` samples of 16 bytes each:

| field | type | notes |
|---|---|---|
| t | u32 | ms since the server started (monotonic) |
| x | u16 | screen x in 1/16 pixel (0 .. 1404*16) |
| y | u16 | screen y in 1/16 pixel (0 .. 1872*16) |
| pressure | u16 | 0 .. 4095 |
| tiltX | i16 | -9000 .. 9000 |
| tiltY | i16 | -9000 .. 9000 |
| distance | u8 | hover distance, 0 .. 255 |
| flags | u8 | bit0 touching, bit1 eraser, bit2 in range, bit3 side button |

A stroke is a run of samples with `touching` set. A sample with `in range` cleared means the pen left the hover area.

### 0x03 ACK
`u32 seq`: an `IMAGE` with this `seq` has been drawn: a frame carrying it has gone to the panel. Sending the next image on the ACK paces the PC to the panel. Every `IMAGE` is ACKed: one that cannot be drawn (wholly off the screen, an empty rect, data that does not decode to `w*h` bytes) is ACKed at once.

### 0x04 TOUCH, a batch of samples (since version 2)
`u16 count`, then `count` samples of 12 bytes each, one per contact that changed:

| field | type | notes |
|---|---|---|
| t | u32 | ms since the server started, the clock of PEN |
| x | u16 | screen x in 1/16 pixel (0 .. 1404*16) |
| y | u16 | screen y in 1/16 pixel (0 .. 1872*16) |
| pressure | u8 | 0 .. 255 |
| size | u8 | the contact's longer axis, 0 .. 255 in the touchscreen's own units |
| id | u8 | tells contacts that are down together apart (0 .. 31) |
| flags | u8 | bit0 touching |

A contact is a run of samples with the same `id` and `touching` set, ended by one with `touching` cleared: the finger lifted, at that sample's x and y (its pressure and size are 0). The `id` is then free for a new contact. Contacts are reported as the touchscreen sees them, so a palm resting on the screen while the pen writes is one too: the PEN samples' `in range` flag tells when.

PEN and TOUCH frames are dropped, not queued, while the PC is not reading (4 MiB of frames waiting).

## PC -> device

### 0x81 IMAGE, replace a rectangle of the screen
| field | type | notes |
|---|---|---|
| seq | u32 | echoed back in ACK |
| x, y, w, h | u16 x4 | target rect in screen pixels, clipped to the screen |
| encoding | u8 | 0 = raw, 1 = zlib (RFC 1950, as produced by `CompressionStream("deflate")`) |
| waveform | u8 | how the rect is refreshed: 0 = auto (grays); 1 = animation, 2 = mono, 3 = pen, fast black/white screen modes the rect stays in while images keep coming, back to grays about 1 s after the last one. A hint: a server started with `REMLINK_PEN_STRATEGY=off` refreshes every image in grays |
| data | rest | `w*h` bytes of 8-bit gray, row-major (0 = black, 255 = white), encoded as given; `w*h` is at most 16 MiB |

### 0x82 CLEAR
`u8 waveform`, as in `IMAGE`. Fills the screen with white.

### 0x83 SET_INK
Where the server draws pen strokes itself, for low latency. It reports the pen everywhere, whatever this says.

| field | type | notes |
|---|---|---|
| on | u8 | 0 = the server draws no ink, and the PC is the only one that paints; 1 = it draws ink (the default) |
| count | u16 | optional, since version 3: the number of rectangles that follow |
| x, y, w, h | u16 x4, `count` times | screen pixels, clipped to the screen |

With `on` set and no rectangles (the fields absent, or `count` 0), ink is drawn on the whole screen. With rectangles, the ink area is their union: a stroke is drawn if the pen comes down inside the area, and only as far as it stays inside it; a stroke that starts outside it leaves no mark, also where it crosses the area. The server switches to its fast pen refresh only where it draws.

### 0x84 BYE
The server exits, and `run.sh` brings the stock UI back.

### 0x85 PING
No payload. The PC sends one every 2 s. After the first PING, the server exits once 10 s pass without one. A link that dies silently (WiFi lost, PC asleep) never gives the server EOF on stdin, so this is how it notices.

When stdin reaches EOF (the PC side quit or the link dropped), the server exits the same way.
