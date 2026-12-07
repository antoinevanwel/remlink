#!/bin/sh
# Copies the agent and its launcher to the tablet. The SSH destination is $1,
# else $REMLINK_HOST, else the tablet's USB address (root@10.11.99.1).
# Uploads under a temporary name and renames, so it also works while the
# agent is running (the running process keeps the old file).
set -e
HOST=${1:-${REMLINK_HOST:-root@10.11.99.1}}
DIR=$(cd "$(dirname "$0")" && pwd)
R=/home/root/remlink
ssh "$HOST" "mkdir -p $R"
scp -q "$DIR/build/remlink-agent" "$HOST:$R/remlink-agent.new"
scp -q "$DIR/run.sh" "$HOST:$R/run.sh.new"
ssh "$HOST" "chmod +x $R/remlink-agent.new $R/run.sh.new && mv $R/remlink-agent.new $R/remlink-agent && mv $R/run.sh.new $R/run.sh"
echo "deployed to $HOST:$R (reconnect to use the new agent)"
