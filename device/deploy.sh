#!/bin/sh
# Copies the agent and its launcher to the tablet. The SSH destination is $1,
# else $REMLINK_HOST, else the tablet's USB address (root@10.11.99.1).
# Uploads under a temporary name and renames, so it also works while the
# agent is running (the running process keeps the old file).
#
# Deploys the prebuilt agent of this package's version, downloaded once from
# its GitHub Release, so deploying needs no SDK. REMLINK_AGENT names another
# agent binary to deploy instead, such as your own build
# (`bun run device:deploy-build` deploys device/build/remlink-agent).
set -e
HOST=${1:-${REMLINK_HOST:-root@10.11.99.1}}
DIR=$(cd "$(dirname "$0")" && pwd)
R=/home/root/remlink
REPO=antoinevanwel/remlink

if [ -n "$REMLINK_AGENT" ]; then
    AGENT=$REMLINK_AGENT
    if [ ! -f "$AGENT" ]; then
        echo "REMLINK_AGENT: no file $AGENT" >&2
        exit 1
    fi
else
    VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$DIR/../package.json")
    AGENT="$DIR/release/v$VERSION/remlink-agent"
    if [ ! -f "$AGENT" ]; then
        URL="https://github.com/$REPO/releases/download/v$VERSION/remlink-agent"
        echo "downloading $URL"
        mkdir -p "$(dirname "$AGENT")"
        curl -fL --progress-bar -o "$AGENT.part" "$URL"
        mv "$AGENT.part" "$AGENT"
    fi
fi

ssh "$HOST" "mkdir -p $R"
scp -q "$AGENT" "$HOST:$R/remlink-agent.new"
scp -q "$DIR/run.sh" "$HOST:$R/run.sh.new"
ssh "$HOST" "chmod +x $R/remlink-agent.new $R/run.sh.new && mv $R/remlink-agent.new $R/remlink-agent && mv $R/run.sh.new $R/run.sh"
echo "deployed to $HOST:$R (reconnect to use the new agent)"
