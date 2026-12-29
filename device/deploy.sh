#!/bin/sh
# Copies the server and its launcher to the tablet. The SSH destination is $1,
# else $REMLINK_HOST, else the tablet's USB address (root@10.11.99.1).
# Uploads under a temporary name and renames, so it also works while the
# server is running (the running process keeps the old file).
# Each version of remlink has a folder of its own on the tablet, the one where
# the link looks (REMOTE_RUN in src/link.ts).
#
# The server is the one in this package, device/bin/remlink-server.
# REMLINK_SERVER names another server binary to deploy instead.
set -e
HOST=${1:-${REMLINK_HOST:-root@10.11.99.1}}
DIR=$(cd "$(dirname "$0")" && pwd)
VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$DIR/../package.json")
R=/home/root/remlink/$VERSION
SERVER=${REMLINK_SERVER:-$DIR/bin/remlink-server}
if [ -z "$VERSION" ]; then
    echo "no version in $DIR/../package.json" >&2
    exit 1
fi
if [ ! -f "$SERVER" ]; then
    echo "no server $SERVER: install remlink from its GitHub Release, or run \`bun run device:build\` in its repository" >&2
    exit 1
fi

ssh "$HOST" "mkdir -p $R"
scp -q "$SERVER" "$HOST:$R/remlink-server.new"
scp -q "$DIR/run.sh" "$HOST:$R/run.sh.new"
ssh "$HOST" "chmod +x $R/remlink-server.new $R/run.sh.new && mv $R/remlink-server.new $R/remlink-server && mv $R/run.sh.new $R/run.sh"
echo "deployed to $HOST:$R (reconnect to use the new server)"
