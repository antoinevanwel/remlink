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

/**
 * Starts a session on the tablet with the `ssh` program on the PATH. It uses
 * `~/.ssh/config` and the keys of the user. iOS and Android do not have this
 * program: use {@link spawnSsh} there.
 */
export function spawnSshProgram(target: SpawnTarget): ServerProcess {
  let ssh = which("ssh")
  if (!ssh) throw new Error("ssh not found on PATH")
  return command(ssh, target.sshArgs).spawn()
}

/** The options of {@link createTabletLink}. */
export type TabletLinkOptions = Omit<LinkOptions, "spawn"> & {
  /**
   * Starts a session. The default is {@link spawnSshProgram}. On iOS and
   * Android, use {@link spawnSsh}. In tests, use the `spawn` of
   * `fakeServer()`.
   */
  spawn?: Spawn
}

/** The link that {@link createTabletLink} makes. */
export type TabletLink = ReturnType<typeof createTabletLink>

/**
 * Makes a link for a SolidRT app. It is the `Link` of `remlink/link`, but
 * `status`, `isConnected` and `hellos` are signals.
 *
 * The screen is blank after each connection. A mirror then sends its page
 * again. If your app draws something else, send it in an effect on `hellos()`.
 * In that effect, `isConnected()` is already `true`.
 *
 * The link reads `hosts` at each connection. For a fixed list, use `() =>
 * list`.
 */
export function createTabletLink(options: TabletLinkOptions) {
  let link = createLink({ ...options, spawn: options.spawn ?? spawnSshProgram })
  let [status, setStatus] = createSignal<LinkStatus>(link.status())
  let [hellos, setHellos] = createSignal(0)
  link.onStatus(setStatus)
  link.onHello(() => setHellos(n => n + 1))
  onSettled(() => () => link.dispose())
  return {
    ...link,
    /** A signal with the current status. */
    status,
    /** Tells if the state is `connected`. It reads the `status` signal. */
    isConnected: () => status().state === "connected",
    /** A signal with the number of connections. The mirror uses it to send the page again. */
    hellos,
  }
}
