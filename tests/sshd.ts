// A real OpenSSH server that plays the tablet: it needs `sshd` on the PATH, and
// runs as the user of the test, on a free loopback port, with keys of its own.

import { file } from "flux:fs"
import { listen } from "flux:net"
import { generateKey } from "flux:ssh"
import { command, which } from "flux:subprocess"
import type { Pairing } from "../src/solidrt/index.ts"

export const LOOPBACK = "127.0.0.1"

/** Runs `script` with sh; `args` are its $1, $2, ... Returns its stdout. */
export async function sh(script: string, ...args: string[]): Promise<string> {
  let { success, stdout, stderr } = await command("sh", ["-c", script, "sh", ...args]).output()
  if (!success) throw new Error(`${script}: ${stderr}`)
  return String(stdout).trim()
}

/** The error that `promise` rejects with. */
export async function rejection(promise: Promise<unknown>): Promise<any> {
  try {
    await promise
  } catch (e) {
    return e
  }
  throw new Error("the promise did not reject")
}

export type Sshd = {
  /** `user@address`, for the user of the test. */
  host: string
  port: number
  /** A key that the server accepts, and the server's own key. */
  pairing: Pairing
  /** The folder of the server. It goes away with it. */
  dir: string
}

/**
 * Runs `body` with a server, which ends with it. With `asHome`, the commands
 * get the folder of the server as HOME, and `bin` in it first on the PATH: they
 * must never reach the ~/.ssh of the person who runs the tests.
 */
export async function withSshd(body: (sshd: Sshd) => Promise<void>, { asHome = false } = {}) {
  let sshd = which("sshd")
  if (!sshd) throw new Error("these tests need sshd (OpenSSH) on the PATH")
  let dir = await sh("mktemp -d")
  try {
    let key = generateKey()
    await sh('mkdir "$1/.ssh" "$1/bin"; ssh-keygen -q -t ed25519 -N "" -C "" -f "$1/host"', dir)
    // Without a newline at its end, as an editor can leave it.
    await file(`${dir}/.ssh/authorized_keys`).write(key.publicKey)
    let free = await listen(0, { host: LOOPBACK })
    let port = free.localPort
    free.close()
    let config = [
      `ListenAddress ${LOOPBACK}:${port}`,
      `HostKey ${dir}/host`,
      `PidFile ${dir}/pid`,
      `AuthorizedKeysFile ${dir}/.ssh/authorized_keys`,
      ...(asHome ? [`ForceCommand HOME=${dir} PATH=${dir}/bin:$PATH sh -c "$SSH_ORIGINAL_COMMAND"`] : []),
      "StrictModes no",
      "UsePAM no",
      "PasswordAuthentication no",
    ]
    await file(`${dir}/config`).write(config.join("\n") + "\n")
    await sh('"$1" -f "$2/config" -E "$2/log"; for i in $(seq 50); do [ -s "$2/pid" ] && exit; sleep 0.1; done; cat "$2/log" >&2; exit 1', sshd, dir)
    let fingerprint = (await sh('ssh-keygen -l -f "$1/host.pub"', dir)).split(" ")[1]
    let host = `${await sh("id -un")}@${LOOPBACK}`
    await body({ host, port, dir, pairing: { privateKey: key.privateKey, hostKey: { type: "ssh-ed25519", fingerprint } } })
  } finally {
    await sh('[ -s "$1/pid" ] && kill "$(cat "$1/pid")"; rm -r "$1"', dir)
  }
}
