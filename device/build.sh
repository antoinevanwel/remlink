#!/bin/sh
# Cross-compiles remlink-server with the reMarkable SDK, and puts it in
# device/bin/, from where it goes in the package. It is not in git: CI builds
# the server of each release (.github/workflows/device.yml).
# Uses the SDK in device/sdk/ (install it with `bun run device:sdk`), or the
# folder REMARKABLE_SDK names.
set -e
DIR=$(cd "$(dirname "$0")" && pwd)
SDK=${REMARKABLE_SDK:-$DIR/sdk}
if [ ! -f "$SDK/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi" ]; then
    echo "no reMarkable SDK in $SDK: run \`bun run device:sdk\` (or set REMARKABLE_SDK)" >&2
    exit 1
fi
. "$SDK/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi"
cmake -S "$DIR" -B "$DIR/build" -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build "$DIR/build"
mkdir -p "$DIR/bin"
cp "$DIR/build/remlink-server" "$DIR/bin/remlink-server"
