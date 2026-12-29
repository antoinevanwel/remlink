// The tablet on WiFi: its address, asked over the USB cable, and a login there
// to see that it works.

import type { Session } from "flux:ssh"
import { USB_HOST } from "../link.ts"
import { openSession, type SshOptionsFor } from "./ssh.ts"

/**
 * The result of {@link findWifi}: the address of the tablet, or why the app
 * cannot use WiFi.
 *
 * | `reason` | Meaning |
 * |---|---|
 * | `"no-wifi"` | The tablet is not connected to WiFi. |
 * | `"unreachable"` | The app cannot log in at the address. The two devices can be on different networks, or the network keeps its devices apart. The tablet can also refuse SSH over WiFi: use `turnOn`. |
 * | `"not-allowed"` | The tablet did not turn on SSH over WiFi. |
 */
export type Wifi = { address: string } | { address: null; reason: "no-wifi" | "unreachable" | "not-allowed" }

/** The options of {@link findWifi}. */
export type WifiOptions = {
  /**
   * Turns on SSH over WiFi on the tablet first. The default is `false`. Newer
   * versions of the tablet's software refuse SSH over WiFi until it is on. It
   * stays on, so do this only if the user agrees.
   */
  turnOn?: boolean
  /** Where to ask the tablet for its address. The default is `USB_HOST`. */
  host?: string
  /** Stops the search. The promise then rejects with the reason of the signal. */
  signal?: AbortSignal
}

// Older versions of the tablet's software do not have the program: there, SSH
// over WiFi is always on.
const TURN_ON = "if command -v rm-ssh-over-wlan >/dev/null; then rm-ssh-over-wlan on; fi"
const GET_ADDRESS = "ip -4 addr show wlan0"
// SSH can need a moment to start on WiFi after it was turned on.
const TRIES = 4
const RETRY_MS = 1000

/**
 * Asks the tablet on the USB cable for its WiFi address, and logs in at that
 * address as a test. `ssh` is the same as for {@link spawnSsh}.
 *
 * To connect by WiFi, add `root@<address>` to the `hosts` of the link. The
 * router can give the tablet a different address later: call this function
 * again when the link is connected by USB.
 *
 * Rejects with an `SshError` of `flux:ssh` if the tablet does not answer by
 * USB. An app that cannot use WiFi is not an error: the result gives the
 * reason.
 */
export async function findWifi(ssh: SshOptionsFor, { turnOn = false, host = USB_HOST, signal }: WifiOptions = {}): Promise<Wifi> {
  let session = await openSession(host, ssh, signal)
  let abort = () => session.close()
  signal?.addEventListener("abort", abort)
  let address: string | undefined
  try {
    signal?.throwIfAborted()
    if (turnOn && !(await turnOnWifi(session))) return { address: null, reason: "not-allowed" }
    let { stdout } = await session.command(GET_ADDRESS).output()
    address = /\binet (\d+(?:\.\d+){3})/.exec(String(stdout))?.[1]
  } catch (e) {
    throw signal?.aborted ? signal.reason : e
  } finally {
    signal?.removeEventListener("abort", abort)
    session.close()
  }
  if (!address) return { address: null, reason: "no-wifi" }

  // A network can keep its devices apart: only a login shows that this works.
  let user = host.includes("@") ? host.slice(0, host.lastIndexOf("@") + 1) : ""
  for (let i = 1; ; i++) {
    try {
      ;(await openSession(user + address, ssh, signal)).close()
      return { address }
    } catch (e) {
      signal?.throwIfAborted()
      // The wrong device, or one without the key: that does not change.
      let { code } = e as { code?: string }
      if (i === TRIES || code === "auth" || code === "host-key") {
        console.warn(`remlink: no login on the tablet's WiFi address: ${e instanceof Error ? e.message : e}`)
        return { address: null, reason: "unreachable" }
      }
    }
    await new Promise<void>(resolve => setTimeout(() => resolve(), RETRY_MS))
    signal?.throwIfAborted()
  }
}

async function turnOnWifi(session: Session): Promise<boolean> {
  let { success, stderr } = await session.command(TURN_ON).output()
  if (!success) console.warn(`remlink: the tablet did not turn on SSH over WiFi: ${String(stderr).trim()}`)
  return success
}
