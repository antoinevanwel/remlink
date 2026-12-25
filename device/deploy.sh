#!/bin/sh
# Copies the server and its launcher to the tablet. The SSH destination is $1,
# else $REMLINK_HOST, else the tablet's USB address (root@10.11.99.1).
# Uploads under a temporary name and renames, so it also works while the
# server is running (the running process keeps the old file).
#
# Deploys the prebuilt server of this package's version, downloaded once from
# its GitHub Release, so deploying needs no SDK. REMLINK_SERVER names another
# server binary to deploy instead, such as your own build
# (`bun run device:deploy-build` deploys device/build/remlink-server).
set -e
HOST=${1:-${REMLINK_HOST:-root@10.11.99.1}}
DIR=$(cd "$(dirname "$0")" && pwd)
R=/home/root/remlink
REPO=antoinevanwel/remlink

if [ -n "$REMLINK_SERVER" ]; then
    SERVER=$REMLINK_SERVER
    if [ ! -f "$SERVER" ]; then
        echo "REMLINK_SERVER: no file $SERVER" >&2
        exit 1
    fi
else
    VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$DIR/../package.json")
    SERVER="$DIR/release/v$VERSION/remlink-server"
    if [ ! -f "$SERVER" ]; then
        URL="https://github.com/$REPO/releases/download/v$VERSION/remlink-server"
        echo "downloading $URL"
        mkdir -p "$(dirname "$SERVER")"
        curl -fL --progress-bar -o "$SERVER.part" "$URL"
        mv "$SERVER.part" "$SERVER"
    fi
fi

ssh "$HOST" "mkdir -p $R"
scp -q "$SERVER" "$HOST:$R/remlink-server.new"
scp -q "$DIR/run.sh" "$HOST:$R/run.sh.new"
ssh "$HOST" "chmod +x $R/remlink-server.new $R/run.sh.new && mv $R/remlink-server.new $R/remlink-server && mv $R/run.sh.new $R/run.sh"
echo "deployed to $HOST:$R (reconnect to use the new server)"
