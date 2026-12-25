// The link to the tablet inside a SolidRT app: remlink's createLink, with
// its status as a signal and a count of the HELLOs it has had, ssh spawned
// through flux:subprocess.
//
// Call createTabletLink() in a component body: it creates its signals and
// registers its cleanup (link.dispose()) there. connect() and disconnect()
// are for event handlers and onSettled.

import { createSignal, onSettled } from "solid-js"
import { command, which } from "flux:subprocess"
import { createLink, type LinkOptions, type LinkStatus, type ServerProcess, type Spawn, type SpawnTarget } from "../link.ts"

/** Starts the session with the `ssh` on PATH: the real tablet. */
export function spawnSsh(target: SpawnTarget): ServerProcess {
  let ssh = which("ssh")
  if (!ssh) throw new Error("ssh not found on PATH")
  return command(ssh, target.sshArgs).spawn()
}

export type TabletLinkOptions = Omit<LinkOptions, "spawn"> & {
  /** Starts a session. Default: spawnSsh; in tests, remlink/testing's fakeServer().spawn. */
  spawn?: Spawn
}

export type TabletLink = ReturnType<typeof createTabletLink>

/**
 * remlink's Link (remlink/link), but with `status` a signal, `isConnected`
 * reading it, and `hellos`, the number of HELLOs so far. A HELLO is a
 * fresh server, which starts on a blank screen: a mirror (mirror.tsx)
 * pushes its page again there, and an effect on `hellos()` is where the app
 * sends what else it draws. An effect on it runs after the flush that
 * brought the "connected" status with it, so `isConnected()` holds there.
 * `hosts` is an accessor, read at every (re)connect; a fixed list is
 * `() => list`.
 */
export function createTabletLink(options: TabletLinkOptions) {
  let link = createLink({ ...options, spawn: options.spawn ?? spawnSsh })
  let [status, setStatus] = createSignal<LinkStatus>(link.status())
  let [hellos, setHellos] = createSignal(0)
  link.onStatus(setStatus)
  link.onHello(() => setHellos(n => n + 1))
  onSettled(() => () => link.dispose())
  return {
    ...link,
    status,
    isConnected: () => status().state === "connected",
    hellos,
  }
}
