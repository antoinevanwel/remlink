import { afterAll, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

// device/run.sh brings xochitl back however a session ends. It runs here with
// stubs first on the PATH for every command that would reach the system
// (systemctl, pidof, flock), a stub server, and its two files in a temporary
// folder. The tablet's own sh is bash (firmware 3.29.2.1); BusyBox's is used
// too where there is one.

const RUN_SH = readFileSync(resolve(import.meta.dir, "../device/run.sh"), "utf8")
const SHELLS = ["sh", "busybox sh"].filter(sh => Bun.which(sh.split(" ")[0]))

let dirs: string[] = []
afterAll(() => {
  for (let dir of dirs) rmSync(dir, { recursive: true, force: true })
})

type Session = {
  /** Whether systemd can freeze xochitl (firmware 3.28 could not). */
  freezes: boolean
  /** Whether the server draws xochitl's screen back at its end. */
  restores: boolean
  /** Whether the SSH link, and stderr with it, is gone when the server ends. */
  dropped: boolean
}

/** Runs one session; the state it leaves xochitl in, and the systemctl verbs that changed it. */
function run(sh: string, { freezes, restores, dropped }: Session): { state: string; calls: string[] } {
  let dir = mkdtempSync(join(tmpdir(), "remlink-run-sh-"))
  dirs.push(dir)
  let script = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  let source = RUN_SH.replace(/^LOCK=.*$/m, `LOCK=${dir}/lock`).replace(/^RESTORED=.*$/m, `RESTORED=${dir}/restored`)
  for (let path of ["/tmp/remlink.lock", "/run/remlink.restored"]) expect(source.includes(path)).toBe(false)
  writeFileSync(join(dir, "run.sh"), source)
  writeFileSync(join(dir, "state"), "active\n")
  writeFileSync(join(dir, "calls"), "")
  script("pidof", "exit 1")
  script("flock", "exit 0")
  script("remlink-server", `sleep 0.2\n${restores ? `: > "$REMLINK_RESTORED_MARKER"` : ""}`)
  script(
    "systemctl",
    `cd "${dir}"
set_state() { echo "$1" > state; }
case "$1" in
  freeze|thaw|stop|start|restart) echo "$1" >> calls ;;
esac
case "$*" in
  "is-active xochitl") sed s/frozen/active/ state ;;
  *FreezerState*) if grep -q frozen state; then echo frozen; else echo running; fi ;;
  *MainPID*) echo 1 ;;
  *ActiveEnterTimestampMonotonic*) echo 0 ;;
  "freeze xochitl") ${freezes ? "set_state frozen" : "exit 1"} ;;
  "stop xochitl") set_state inactive ;;
  "thaw xochitl"|"start xochitl"|"restart xochitl") set_state active ;;
esac`,
  )
  // A reader that is gone at once stands in for the dropped link.
  let line = `${sh} "${dir}/run.sh" 2>&1 >/dev/null | ${dropped ? "true" : "cat"}`
  Bun.spawnSync(["sh", "-c", line], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 5000 })
  return { state: readFileSync(join(dir, "state"), "utf8").trim(), calls: readFileSync(join(dir, "calls"), "utf8").split("\n").filter(Boolean) }
}

for (let sh of SHELLS) {
  for (let dropped of [false, true]) {
    // /proc/uptime, which run.sh reads, is Linux's.
    test.skipIf(process.platform !== "linux")(`run.sh brings xochitl back, the link ${dropped ? "dropped" : "up"} (${sh})`, () => {
      // Its screen drawn back: only thawed.
      expect(run(sh, { freezes: true, restores: true, dropped })).toEqual({ state: "active", calls: ["freeze", "thaw"] })
      // A wrong picture on the screen: restarted.
      expect(run(sh, { freezes: true, restores: false, dropped })).toEqual({ state: "active", calls: ["freeze", "thaw", "restart"] })
      // Stopped, for want of a freeze: started.
      expect(run(sh, { freezes: false, restores: false, dropped })).toEqual({ state: "active", calls: ["freeze", "stop", "start"] })
    })
  }
}
