# Develop remlink

This document is for work on remlink itself. To use remlink in your app, read
the [README](README.md).

## Contents

- [Set up](#set-up)
- [Repository](#repository)
- [Test and check](#test-and-check)
- [Rules for changes](#rules-for-changes)
- [Try a change in your app](#try-a-change-in-your-app)
- [Server](#server): [deploy](#deploy-the-server), [try](#try-the-server),
  [build](#build-the-server), [environment variables](#environment-variables),
  [screen modes](#check-the-screen-modes)
- [Release](#release)

## Set up

You need [Bun](https://bun.sh). In a clone of this repository, install the
packages:

```sh
bun install
```

The package and the tests of the SolidRT module need the server,
`device/bin/remlink-server`. [Build it](#build-the-server), or download the
server of the last release:

```sh
mkdir -p device/bin
curl -fL -o device/bin/remlink-server \
  https://github.com/antoinevanwel/remlink/releases/download/v<version>/remlink-server
```

`bun test` fails if this server does not have the version in `package.json`.
Build the server in that case.

## Repository

| Path | Contents |
|---|---|
| `src/` | The TypeScript library, one file for each module. |
| `src/solidrt/` | The `remlink/solidrt` module. |
| `test/` | Tests for `bun test`. |
| `tests/` | Tests for `sol test`, for the SolidRT module. |
| `device/` | The server (C++17 and Qt 6) and its scripts. |
| `device/bin/remlink-server` | The server for the tablet. It is not in git. `bun run device:build` writes it. |
| `device/tools/client.ts` | The test client. |
| `device/probe/` | The probe for the screen modes. |
| `docs/api/` | The API reference. A script writes it from the comments in `src/`. |
| `tools/api-docs/` | The script for the API reference. |
| `docs/solidrt.md` | The guide for SolidRT apps. |
| `examples/` | Examples for SolidRT apps. |
| `docs/protocol.md` | The protocol between the computer and the server. |

## Test and check

```sh
bun test                # test the library and the examples in the documents
bun run check           # check the types of the library
bun run test:solidrt    # test the SolidRT module, on the GPU
bun run check:solidrt   # check the types of the SolidRT module
bun run docs:api        # write docs/api/ again
```

GitHub runs the tests and the type checks for each push to `main` and for each
pull request (`.github/workflows/tests.yml`). The badge in the README shows the
result for `main`. A release does not wait for the tests, so run them before you
add the tag.

## Rules for changes

- If you change a public function, type or comment, run `bun run docs:api`. Do
  not edit `docs/api/` by hand. The script fails if a public name has no
  comment.
- If you change the protocol, change `docs/protocol.md`, `src/protocol.ts` and
  `device/src/protocol.h` together.
- Use only TypeScript that a runtime can strip. Do not use enums, namespaces or
  parameter properties. `bun run check` finds them.
- `device/deploy.sh` and `src/solidrt/install.ts` install the server in the same
  way. Change them together.
- Import a file with `with { type: "binary" }` only in a `.tsx` module. In a `.ts`
  module of a package, the bundler of SolidRT gives a path and no bytes.
  `test/app-package.test.ts` installs the server from an app that has the package,
  and finds this mistake.
- `tests/ssh.test.tsx` and `tests/setup.test.tsx` need `sshd` (OpenSSH) on the
  computer. Each test starts its own server on a free local port.
- Apps with different versions of remlink use the same tablet. Do not change the
  lock file, the name of the server process, or the effect of `SIGTERM`. The
  comment at the top of `device/run.sh` gives the reason.
- A mistake in `device/run.sh` stays on the tablet until each app has a new
  version. Change this file only if necessary.
- If you change the server, [build it](#build-the-server) again before you test
  or deploy.
- The root `tsconfig.json` does not include `src/solidrt/` and `tests/`.
  `tests/tsconfig.json` includes them. `examples/tsconfig.json` uses the same
  options.

## Try a change in your app

1. Make a package in this repository:

   ```sh
   bun pm pack
   ```

2. Install the package in your app. Use a relative path, because `bun add`
   writes the path to `package.json`:

   ```sh
   bun add ../remlink/remlink-<version>.tgz
   ```

3. After each change, make the package again. Then run `bun install --force` in
   your app.

Do not use `file:` or `link:`. They also install the `node_modules` of this
repository, and your app then has two copies of Solid.

The package contains the server from `device/bin/`. If you change the server,
[build it](#build-the-server) before you make the package.

## Server

### Deploy the server

```sh
bun run device:deploy [host]
```

This deploys `device/bin/remlink-server` to the folder of the version in
`package.json`. The link does not replace a version that is on the tablet, so run
this after each change of the server or of `run.sh`. The README tells
[which host the script uses](README.md#deploy-the-server).

### Try the server

Start the test client:

```sh
bun run device:client [host] [--demo SECONDS] [--env NAME=VALUE ...]
```

The client prints each stroke and each touch. Type a key, then press Enter:

| Key | Action |
|---|---|
| `p` | Show a test pattern. |
| `r` | Show a rectangle. |
| `c` | Clear the screen. |
| `i` | Turn the ink on or off. |
| `a` | Draw ink only in a box. |
| `q` | Quit. |

### Build the server

You need the reMarkable SDK only if you change the server. The SDK uses 1.4 GB.

```sh
bun run device:sdk             # install the SDK in device/sdk/ (one time)
bun run device:build           # build device/bin/remlink-server
bun run device:deploy [host]   # deploy it
```

The same source and SDK always give the same file, also in a different
directory.

- `device/sdk.sh` installs the SDK for firmware 3.29.1.0. The server also runs
  on 3.29.2.1. For other firmware, read the comment at the top of the script.
- To use an SDK in a different directory, set `REMARKABLE_SDK`.
- To deploy a different binary, set `REMLINK_SERVER` to its path.
- The SDK contains its own absolute path. If you move the project, delete
  `device/sdk/` and `device/build/`. Then install the SDK again.

### Environment variables

The server reads these variables. To set them, use the `--env` option of the
test client.

| Variable | Default | Description |
|---|---|---|
| `REMLINK_PEN_STRATEGY` | `item` | How the ink uses the fast pen mode of the screen: `item`, `global` or `off`. With `off`, all images also refresh in grays. |
| `REMLINK_NO_PEN_MODE` | not set | If set, the same as `REMLINK_PEN_STRATEGY=off`. |
| `REMLINK_PEN_DEVICE` | `/dev/input/event1` | The input device of the pen. |
| `REMLINK_PEN_MAP` | `v,1-u` | The pen axes for screen x and y. Use two of `u`, `v`, `1-u`, `1-v`. |
| `REMLINK_TOUCH_DEVICE` | `/dev/input/event2` | The input device of the touchscreen. If it does not exist, there is no touch input. |
| `REMLINK_TOUCH_MAP` | `u,1-v` | The touch axes for screen x and y. |
| `REMLINK_GRAB_DEVICES` | `/dev/input/event0` | The input devices of the power button, with commas between them. A press ends the session. |

`run.sh` sets `REMLINK_FROZEN_XOCHITL` and `REMLINK_RESTORED_MARKER`. Do not set
them yourself.

### Check the screen modes

Do this after a firmware update. You need the [SDK](#build-the-server).

1. Build the probe and run it on the tablet:

   ```sh
   . device/sdk/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi
   cmake -S device/probe -B device/probe/build && cmake --build device/probe/build
   scp device/probe/build/epaper_probe <host>:/tmp/ && ssh <host> /tmp/epaper_probe
   ```

2. Compare the output with the values in `device/src/EpaperMode.h` and
   `device/src/EpaperMode.cpp`.

The probe prints the screen modes of the reMarkable e-paper library
(`libqsgepaper.so`).

## Release

1. Set the new version in `package.json`, in `device/CMakeLists.txt` and in the
   install command of the [quick start](README.md#quick-start).
2. Run `bun run device:build`. The server contains its version.
3. Run the [tests and checks](#test-and-check). `bun test` fails if the versions
   are different.
4. Commit the change and add a `vX.Y.Z` tag.
5. Push the commit and the tag together.

The tag starts a GitHub workflow. The workflow builds the server, puts it in the
package, and publishes the package and the server as a GitHub Release. Apps can
install the version when the workflow is complete. The log of the workflow shows
how each released server was built.
