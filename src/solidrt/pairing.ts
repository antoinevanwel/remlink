// The first login on a tablet, without a terminal: with the tablet's password,
// one time, to leave a key of the app there. After that the app logs in with
// the key.

import type { Auth } from "flux:ssh"
import { USB_HOST } from "../link.ts"
import { SetupError } from "./setup-error.ts"
import { openSession, type SshOptions } from "./ssh.ts"

/**
 * What an app must store to log in on its tablet. It is plain JSON.
 *
 * It contains a private key, which gives full access to the tablet. Keep it in
 * a file that only the user can read: `write(..., { private: true })` of
 * `flux:fs`.
 */
export type Pairing = {
  /** The private key of the app. The tablet has the public key. */
  privateKey: string
  /** The key of the tablet. The app connects only to a tablet with this key. */
  hostKey: { type: string; fingerprint: string }
}

/** The options of {@link pairTablet}. */
export type PairOptions = {
  /** The password of the tablet. The tablet shows it in its settings. */
  password: string
  /** A name for the key, for example the name of the app: one line of text. It goes in the list of keys on the tablet. */
  comment?: string
  /**
   * The pairing that the app has already. The tablet then gets the same key
   * again, so it has no old keys of the app. The key of the tablet can be
   * different: a tablet has a new one after a factory reset.
   */
  pairing?: Pairing
  /**
   * The tablet, as `user@address`. The default is `USB_HOST`. With a different
   * host, you must also give `hostKey`.
   */
  host?: string
  /**
   * The check of the tablet's key, before the password goes to the tablet. For
   * `USB_HOST`, the default accepts each key. Without the USB cable, a different
   * device on the network can have that address, and it then gets the password.
   * Thus tell the user to connect the cable first. On a network, a different device can answer: show the fingerprint to the
   * user, and return `true` if the user accepts it.
   */
  hostKey?: SshOptions["hostKey"]
  /** The SSH port. The default is 22. */
  port?: number
  /** Stops the pairing. The promise then rejects with the reason of the signal. */
  signal?: AbortSignal
}

// Adds the key on stdin, if it is not there. The empty line is for a file that
// does not end with one.
const ADD_KEY =
  `umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && key=$(cat) && ` +
  `{ grep -qxF "$key" ~/.ssh/authorized_keys || printf '\\n%s\\n' "$key" >> ~/.ssh/authorized_keys; }`

/**
 * Logs in on the tablet with its password, and adds a key of the app to it. The
 * tablet must be on the USB cable. The app does not need the password again.
 *
 * Store the result, and give it to {@link loginOptions}. Rejects with an
 * `SshError` of `flux:ssh`: the code is `"auth"` for a password that is not
 * correct, and `"unreachable"` or `"timeout"` for a tablet that does not
 * answer. Rejects with a {@link SetupError} if the tablet does not take the
 * key.
 */
export async function pairTablet(options: PairOptions): Promise<Pairing> {
  return pairWith({ password: options.password }, options)
}

/** {@link pairTablet} with another login: only a server that runs as root can check a password, and that of the tests does not. */
export async function pairWith(auth: Auth, options: Omit<PairOptions, "password">): Promise<Pairing> {
  let { host = USB_HOST, comment, pairing, hostKey, port, signal } = options
  if (!hostKey) {
    if (host !== USB_HOST) throw new TypeError("pairTablet needs hostKey for a host that is not USB_HOST")
    hostKey = () => true
  }
  // A second line would be a second key on the tablet.
  if (comment && /[\r\n]/.test(comment)) throw new TypeError("comment must be one line")
  let session = await openSession(host, { auth, hostKey, port }, signal)
  let abort = () => session.close()
  signal?.addEventListener("abort", abort)
  try {
    signal?.throwIfAborted()
    let { generateKey, parsePrivateKey } = await import("flux:ssh")
    let privateKey = pairing?.privateKey ?? generateKey({ comment }).privateKey
    let { publicKey } = await parsePrivateKey(privateKey)
    let { success, code, stderr } = await session.command(ADD_KEY, { stdin: publicKey }).output()
    if (!success) throw new SetupError("pair", `the tablet did not take the key: ${String(stderr).trim() || `exit ${code}`}`)
    let { type, fingerprint } = session.hostKey
    return { privateKey, hostKey: { type, fingerprint } }
  } catch (e) {
    throw signal?.aborted ? signal.reason : e
  } finally {
    signal?.removeEventListener("abort", abort)
    session.close()
  }
}

/**
 * Gives the options for {@link spawnSsh}, {@link installServer},
 * {@link updateServer} and {@link findWifi}. They are the same by USB and by
 * WiFi.
 */
export function loginOptions(pairing: Pairing): SshOptions {
  return { auth: { privateKey: pairing.privateKey }, hostKey: pairing.hostKey }
}
