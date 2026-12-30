#!/bin/sh
# Runs remlink-server in place of the stock UI (xochitl) and always brings
# xochitl back, however the server ends: BYE, the power button, the SSH link
# dropping (stdin EOF or the server's heartbeat timeout), a crash, or a signal.
# stdin/stdout are the protocol; stderr is the log.
#
# xochitl is frozen (cgroup freezer, `systemctl freeze`), not stopped: a
# stopped xochitl comes back through a cold start ("loading", then the
# passcode). systemd suspends xochitl's 60 s watchdog while the unit is
# frozen and restarts it fresh at the thaw. The server, told the frozen pid
# in REMLINK_FROZEN_XOCHITL:
# - grabs the input devices (src/Evdev.h), or the thawed xochitl would
#   replay the session's strokes and taps into the open document;
# - takes a private /tmp, where the epaper library's single-instance locks
#   live, since the frozen xochitl still holds its own;
# - captures xochitl's screen image and draws it back as its last frame
#   (src/XochitlScreen.h), because the thawed xochitl only repaints what
#   changes. It creates $RESTORED when it did. Without that marker (no
#   valid image, a crash) xochitl is restarted instead of thawed.
#
# Two hazards this script exists to avoid:
# - xochitl crashes when it is stopped while still starting up, and a crash
#   of xochitl REBOOTS the tablet (OnFailure=remarkable-fail.service). So a
#   freshly started xochitl is given time to settle before it is frozen.
# - Two sessions overlapping (a reconnect while the previous session is
#   still restoring xochitl) would stop xochitl mid-start. Sessions are
#   serialized with a lock; a new one asks the old server to quit first.
#
# Each version of remlink has this script and its server in a folder of its own,
# and apps with different versions use the same tablet. What one version must
# find of another can thus never change:
# - the lock file (LOCK below): who has it is the only one to touch xochitl,
#   and leaves it running;
# - the name of the server's process, remlink-server, and SIGTERM, which makes
#   it draw xochitl's screen back and quit.
DIR=$(cd "$(dirname "$0")" && pwd)
LOCK=/tmp/remlink.lock
SETTLE_S=15

# stderr is the SSH link: once that has dropped, a log line raises SIGPIPE,
# which would end this script before restore() has brought xochitl back.
trap '' PIPE

log() { echo "run.sh: $*" >&2; }

# The code of a shell that does not find a program: the link then knows that the
# server is not installed. Before anything is done to xochitl.
if [ ! -x "$DIR/remlink-server" ]; then
    log "no remlink-server in $DIR"
    exit 127
fi

# Ask a previous session's server to quit; its run.sh restores xochitl and
# releases the lock, which we then wait for.
if pid=$(pidof remlink-server); then
    log "previous server $pid still running, asking it to quit"
    kill $pid 2>/dev/null
fi
exec 9>"$LOCK"
if ! flock -w 30 9; then
    log "previous session did not finish within 30 s, giving up"
    exit 1
fi

RESTORED=/run/remlink.restored

restore() {
    if [ "$(systemctl show xochitl -p FreezerState --value)" != running ]; then
        systemctl thaw xochitl || log "thaw failed"
        if [ ! -e "$RESTORED" ]; then
            # The screen shows the server's picture, and the thawed xochitl
            # would only repaint what changes: restart it so it redraws.
            log "xochitl's screen was not restored, restarting xochitl"
            systemctl reset-failed xochitl 2>/dev/null
            systemctl restart xochitl
        fi
    fi
    rm -f "$RESTORED"
    # Not running (the freeze found it stopped, or it died): cold start it.
    # xochitl allows 4 starts per 10 minutes; clear the counter so a busy
    # dev loop can never leave the tablet without its UI.
    if [ "$(systemctl is-active xochitl)" != active ]; then
        log "xochitl not active, starting it"
        systemctl reset-failed xochitl 2>/dev/null
        systemctl start xochitl
    fi
}

# Waits until xochitl has been active for SETTLE_S seconds (or is not running).
settle_xochitl() {
    i=0
    while [ $i -lt 60 ]; do
        state=$(systemctl is-active xochitl)
        case "$state" in
            active)
                # Whole seconds in shell arithmetic (64-bit). Not awk: BusyBox
                # awk's %d clamps at 2^31-1, so microseconds of uptime past
                # 35.8 minutes made the age negative and this loop sleep forever.
                since=$(systemctl show xochitl -p ActiveEnterTimestampMonotonic --value)
                now=$(cut -d. -f1 /proc/uptime)
                age=$(( now - since / 1000000 ))
                [ "$age" -ge "$SETTLE_S" ] && return 0
                log "xochitl started ${age}s ago, waiting for it to settle"
                sleep $((SETTLE_S - age))
                ;;
            activating|reloading|deactivating)
                sleep 1
                ;;
            *)
                return 0  # inactive or failed: nothing to freeze
                ;;
        esac
        i=$((i + 1))
    done
}

settle_xochitl
trap restore EXIT
trap 'exit 1' HUP INT TERM

rm -f "$RESTORED"
if systemctl freeze xochitl; then
    export REMLINK_FROZEN_XOCHITL=$(systemctl show xochitl -p MainPID --value)
    export REMLINK_RESTORED_MARKER=$RESTORED
elif [ "$(systemctl is-active xochitl)" = active ]; then
    # Freezing unsupported (3.28's cgroup layout could not freeze units):
    # stop it as before; restore() starts it again, with a cold start.
    log "could not freeze xochitl, stopping it instead"
    systemctl stop xochitl
fi
QT_QPA_EVDEV_TOUCHSCREEN_PARAMETERS="rotate=180:invertx" \
QT_QUICK_BACKEND=epaper \
    "$DIR/remlink-server" -platform epaper "$@"
CODE=$?
# 127 is also the code of a server that does not find a library: it is installed.
[ $CODE = 127 ] && CODE=126
exit $CODE
