# remlink

Use a reMarkable 2 as a pen tablet and second screen for a program on your
computer. The tablet runs a small agent in place of its own UI; the
computer reaches it over SSH (USB or WiFi), receives pen samples (position,
pressure, tilt, eraser) and touches (every finger, with pressure and
contact size) and sends grayscale images back, for the whole screen or any
rectangle of it.

The host side is TypeScript built on web-standard APIs (`Uint8Array`,
`DataView`, `TextDecoder`, `CompressionStream`, web streams), and runs under
Bun, Node or any runtime that has them.

## Contents

- `device/`: the agent (C++17, Qt 6 from the reMarkable SDK) and its
  launcher `run.sh`, which freezes the stock UI (xochitl) for the session
  and always brings it back. The agent draws xochitl's screen back before it
  quits, so xochitl resumes where it was, without its loading screen or the
  passcode (the header of `run.sh` has the details).
- `docs/protocol.md`: the wire protocol, binary and length-prefixed, over
  the SSH session's stdin and stdout.
- `src/`, the host side, one module per export:
  - `remlink/protocol`: frame encoders, `FrameDecoder`, the `ENCODING` and
    `WAVEFORM` constants, and gray conversion helpers.
  - `remlink/link`: `createLink`, a session with reconnects and host
    fallback, status listeners, `onPen`, `onTouch` (see "Touch"), `onHello`,
    `sendImage` (any rectangle of the screen, with an optional fast
    `WAVEFORM` for video or animation; resolves once the panel has shown
    it, so awaiting it paces the sender to the panel), `sendPage` (the
    whole screen) and `clear`, then `disconnect` (asks the agent to quit,
    which restores the tablet's UI) or `dispose` (kills it at once, for
    teardown). You
    supply `spawn(args)`, which starts `ssh` and returns its stdin, stdout
    and stderr as web streams; `log` receives the agent's log lines (default
    `console.log`) and `remoteCommand` overrides the launcher path on the
    tablet.
  - `remlink/strokes`: `StrokeBuilder`, pen samples to pressure-width
    polyline chunks (the same width mapping as the agent's own ink).
  - `remlink/gray-zlib`: page RGBA to the zlib gray IMAGE payload.
  - `remlink/pixels`: crop or pad a page to the exact screen size.
- `device/tools/client.ts`: a raw-protocol test client for the agent
  (`bun run device:client [host] [--demo SECONDS] [--env NAME=VALUE ...]`;
  it prints every pen stroke and touch; type `p` pattern, `r` rectangle,
  `c` clear, `i` toggle ink, `q` quit).
- `device/probe/`: prints the screen-mode types and values the stock e-paper
  library (`libqsgepaper.so`, which ships no header) exposes. `EpaperMode`
  calls that library with these values; re-run the probe after a firmware
  update to check they still hold (see "Device setup").

## Usage

Install it from GitHub; the package is its TypeScript sources, with no
build step:

```sh
bun add github:antoinevanwel/remlink
```

To put the agent on the tablet from a project that depends on remlink, run
`sh node_modules/remlink/device/deploy.sh [host]`: it downloads the prebuilt
agent (see "Device setup"). Building the agent is done from a clone of this
repository.

```ts
import { createLink, USB_HOST } from "remlink/link"

let link = createLink({
  hosts: () => [USB_HOST, "my-tablet-wifi"], // SSH destinations, tried in order
  spawn: args => {
    let p = Bun.spawn(["ssh", ...args], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    return {
      stdin: new WritableStream({ write: c => void (p.stdin.write(c), p.stdin.flush()) }),
      stdout: p.stdout,
      stderr: p.stderr,
      kill: () => p.kill(),
      status: async () => ({ code: await p.exited }),
    }
  },
})
link.onStatus(s => console.log(s.state))
link.onPen(samples => { /* ... */ })
link.onTouch(samples => { /* ... */ })
link.connect()
```

## Touch

`onTouch` receives batches of `TouchSample`: `id`, `x`, `y` (screen pixels),
`pressure` (0..1), `size` and `touching`, with `t` on the clock of the pen
samples. Fingers that are down together have different `id`s; a contact
ends with one sample whose `touching` is false, where the finger lifted.

```ts
import type { TouchSample } from "remlink/protocol"

let fingers = new Map<number, TouchSample>()
link.onTouch(samples => {
  for (let s of samples) s.touching ? fingers.set(s.id, s) : fingers.delete(s.id)
})
link.onStatus(() => fingers.clear()) // a dropped link sends no last samples
```

The agent reports what the touchscreen sees and leaves the meaning to you.
A palm resting on the screen while the pen writes is a contact like any
other: ignore touch while the pen samples say `inRange`, and for a moment
after. Touch needs an agent that says `proto` 2 or more in its HELLO; an
older one sends none.

## Device setup

Prerequisites: key-based SSH access to the tablet (the link uses
`BatchMode=yes`). The scripts reach the tablet at the host you pass, else
`REMLINK_HOST`, else its USB address `root@10.11.99.1`. An alias in
`~/.ssh/config` is the easy way to pin the key, and to add the tablet's WiFi
address (`HostKeyAlias 10.11.99.1` lets both share one host key).

```sh
bun run device:deploy [host]     # copy the agent and run.sh to /home/root/remlink
bun run device:client [host]     # try it: prints HELLO and pen strokes
```

`device:deploy` downloads the prebuilt agent of the package's version from
its GitHub Release (a `vX.Y.Z` tag publishes one), so no SDK is needed.
`REMLINK_AGENT=path/to/remlink-agent` deploys another agent binary instead.
To build the agent yourself:

```sh
bun run device:sdk               # once: the reMarkable SDK into device/sdk/ (1.4 GB)
bun run device:build             # cross-compile it
bun run device:deploy-build [host]  # deploy that build instead of the release
```

`device/sdk.sh` pins the toolchain for firmware 3.29.1.0 (its agent also
runs on 3.29.2.1); its header says how to install another. `REMARKABLE_SDK`
points `device:build` at an SDK installed elsewhere. The SDK bakes in the
absolute path it was installed to: after moving or renaming the project,
delete `device/sdk/` and `device/build/` and run `device:sdk` again.

The agent reads these environment variables (pass them with the test
client's `--env`):

- `REMLINK_PEN_STRATEGY`: how ink switches the e-paper to its fast pen mode,
  `item` (default), `global` or `off` (see `device/src/EpaperMode.h`).
  `REMLINK_NO_PEN_MODE` set means `off`. `off` also ignores the IMAGE
  waveform: every image is refreshed in grays.
- `REMLINK_PEN_DEVICE`: the pen's input device (default `/dev/input/event1`).
- `REMLINK_PEN_MAP`: how the digitizer axes map to screen x,y, two of `u`,
  `v`, `1-u`, `1-v` (default `v,1-u`, the rM2's).
- `REMLINK_TOUCH_DEVICE`: the touchscreen's input device (default
  `/dev/input/event2`). Without one the session runs without touch.
- `REMLINK_TOUCH_MAP`: the same for the touchscreen's axes (default `u,1-v`,
  the rM2's).
- `REMLINK_GRAB_DEVICES`: input devices the agent does not read, grabbed for
  the session all the same so the thawed xochitl doesn't replay their input
  (default `/dev/input/event0`, the power key). The pen and the touchscreen
  are grabbed by their readers.

`run.sh` sets `REMLINK_FROZEN_XOCHITL` and `REMLINK_RESTORED_MARKER` itself.

After a firmware update, check the agent's log (its stderr) at the start of
a session: `captured xochitl's screen` means the screen restore still
works. If it says `cannot restore xochitl's screen`, the session still
runs, but xochitl is restarted at the end (loading screen, passcode).

To run the probe:

```sh
. device/sdk/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi
cmake -S device/probe -B device/probe/build && cmake --build device/probe/build
scp device/probe/build/epaper_probe <host>:/tmp/ && ssh <host> /tmp/epaper_probe
```

## Development

```sh
bun test         # protocol, strokes, gray-zlib, and the link against a fake agent
bun run check    # typecheck
```

Keep `device/src/protocol.h` and `src/protocol.ts` in step with
`docs/protocol.md`.
