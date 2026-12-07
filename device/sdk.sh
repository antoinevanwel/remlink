#!/bin/sh
# Installs the reMarkable SDK (the cross-compiling toolchain; its distro is
# called "codex") into device/sdk/, where build.sh finds it. About 1.4 GB
# installed, plus a 330 MB download.
#
# Pinned to the toolchain for firmware 3.29.1.0, which also builds an agent
# that runs on 3.29.2.1. For another firmware, take the toolchain URL from
# developer.remarkable.com, delete device/sdk/ and run this with SDK_URL set.
# SDK_INSTALLER=path/to/toolchain.sh installs from a file already on disk.
set -e
SDK_URL=${SDK_URL:-https://storage.googleapis.com/remarkable-codex-toolchain/3.29.1.0/remarkable-production-image-6.0.112-rm2-public-x86_64-toolchain.sh}
DIR=$(cd "$(dirname "$0")" && pwd)
SDK="$DIR/sdk"

if [ -f "$SDK/environment-setup-cortexa7hf-neon-remarkable-linux-gnueabi" ]; then
    echo "SDK already installed in $SDK (delete it to reinstall)"
    exit 0
fi

INSTALLER=$SDK_INSTALLER
if [ -z "$INSTALLER" ]; then
    mkdir -p "$SDK"
    INSTALLER="$SDK.download.sh"
    echo "downloading $SDK_URL"
    curl -fL --progress-bar -o "$INSTALLER.part" "$SDK_URL"
    mv "$INSTALLER.part" "$INSTALLER"
fi
sh "$INSTALLER" -y -d "$SDK"
if [ -z "$SDK_INSTALLER" ]; then rm -f "$INSTALLER"; fi
echo "SDK installed in $SDK"
