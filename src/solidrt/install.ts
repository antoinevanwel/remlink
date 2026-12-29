// Installs the server on the tablet from the app itself: what
// device/deploy.sh does, for a phone or a computer without a shell. Keep the
// two the same. The server and its launcher are in the package, and SolidRT's
// bundler puts them in the app.

/// <reference path="./server-files.d.ts" />

import type { Session } from "flux:ssh"
import { version } from "../../package.json"
import serverFile from "../../device/bin/remlink-server" with { type: "binary" }
import launcherFile from "../../device/run.sh" with { type: "binary" }
import { REMOTE_RUN } from "../link.ts"
import type { Hello } from "../protocol.ts"
import type { TabletLink } from "./link.ts"
import { SetupError } from "./setup-error.ts"
import { openSession, type SshOptionsFor } from "./ssh.ts"

/**
 * The version of the server in this package, which {@link installServer}
 * installs. To compare it with the server on the tablet, use
 * {@link serverState}.
 */
export const SERVER_VERSION: string = version

/** The options of {@link installServer}. */
export type InstallOptions = {
  /**
   * The path of the launcher on the tablet, the same as the `remoteCommand`
   * of the link. It must be an absolute path in a directory, without spaces
   * and quotes. The server goes in the same directory. The default is
   * `REMOTE_RUN` of `remlink/link`.
   */
  remoteCommand?: string
  /**
   * Stops the installation. The promise then rejects with the reason of the
   * signal.
   */
  signal?: AbortSignal
}

/** The options of {@link updateServer}. */
export type UpdateOptions = Pick<InstallOptions, "signal">

// The link gives the path to the shell of the tablet as it is: take only what
// that shell does not change, so that the link can start what is installed.
const PLAIN_PATH = /^(\/[\w.+-]+){2,}$/

async function run(session: Session, line: string, stdin?: Uint8Array) {
  let { success, code, signal, stderr } = await session.command(line, { stdin }).output()
  if (!success) throw new SetupError("copy", `could not install the server: ${String(stderr).trim() || `exit ${code ?? signal}`}`)
}

/**
 * Installs the server on the tablet, or updates it. The server is a part of
 * the app, so this does not need the internet. It does not need an `ssh`
 * program, so it also works on iOS and Android.
 *
 * `host` and `ssh` are the same as for the link and {@link spawnSsh}. The
 * promise rejects with an `SshError` of `flux:ssh` if the login fails or the
 * connection drops, and with a {@link SetupError} if the tablet does not take
 * the files. The tablet then keeps the server that it had.
 *
 * You can call the function during a session. The new server starts at the
 * next connection. To install and connect again in one step, use
 * {@link updateServer}.
 */
export async function installServer(host: string, ssh: SshOptionsFor, options: InstallOptions = {}): Promise<void> {
  return installFiles(host, ssh, { server: serverFile, launcher: launcherFile }, options)
}

/** Puts `files` on the tablet: {@link installServer}, and its tests. */
export async function installFiles(
  host: string,
  ssh: SshOptionsFor,
  files: { server: Uint8Array; launcher: Uint8Array },
  { remoteCommand = REMOTE_RUN, signal }: InstallOptions = {},
): Promise<void> {
  if (!PLAIN_PATH.test(remoteCommand)) throw new TypeError(`remoteCommand must be a plain absolute path: ${remoteCommand}`)
  let session = await openSession(host, ssh, signal)
  let abort = () => session.close()
  signal?.addEventListener("abort", abort)
  try {
    signal?.throwIfAborted()
    let dir = remoteCommand.slice(0, remoteCommand.lastIndexOf("/"))
    let binary = `${dir}/remlink-server`
    await run(session, `mkdir -p ${dir}`)
    await run(session, `cat > ${binary}.new || { rm -f ${binary}.new; exit 1; }`, files.server)
    await run(session, `cat > ${remoteCommand}.new || { rm -f ${remoteCommand}.new; exit 1; }`, files.launcher)
    // Only now, with both copies complete: a session that drops before this
    // changes nothing. A rename, so that a server that runs keeps its own file.
    await run(
      session,
      `chmod +x ${binary}.new ${remoteCommand}.new && mv ${binary}.new ${binary} && mv ${remoteCommand}.new ${remoteCommand}`,
    )
  } catch (e) {
    throw signal?.aborted ? signal.reason : e
  } finally {
    signal?.removeEventListener("abort", abort)
    session.close()
  }
}

/** `x.y.z` as numbers; null for anything else. */
function parseVersion(text: string): number[] | null {
  return /^(\d+)\.(\d+)\.(\d+)$/.exec(text)?.slice(1).map(Number) ?? null
}

/**
 * Compares the server on the tablet with {@link SERVER_VERSION}. Offer an
 * update only for `"older"`. A `"newer"` server comes from an app with a newer
 * remlink, and it also works with this app.
 *
 * A version that is not three numbers, such as `"fake"` of `fakeServer()`,
 * gives `"current"`.
 */
export function serverState(hello: Pick<Hello, "server">): "current" | "older" | "newer" {
  let theirs = parseVersion(hello.server)
  let ours = parseVersion(SERVER_VERSION)
  if (!theirs || !ours) return "current"
  let i = theirs.findIndex((n, at) => n !== ours[at])
  if (i < 0) return "current"
  return theirs[i] < ours[i] ? "older" : "newer"
}

/**
 * Installs the server on the tablet that `link` is connected to, and connects
 * again. The screen of the tablet is then blank, as after each connection.
 *
 * `ssh` is the same as for {@link spawnSsh}. The path on the tablet is the
 * `remoteCommand` of the link.
 *
 * Resolves when the new server has sent its HELLO. Rejects with the errors of
 * {@link installServer}, and with a {@link SetupError} with the code `"start"`
 * if the first connection after the installation fails. The link then tries
 * again, as after each error, and can still connect. If you call `disconnect()`
 * during the update, or the link stops with its component, the promise also
 * rejects with `"start"`, and the link stays disconnected.
 */
export async function updateServer(link: TabletLink, ssh: SshOptionsFor, options: UpdateOptions = {}): Promise<Hello> {
  return updateWith(link, host => installServer(host, ssh, { ...options, remoteCommand: link.remoteCommand }), options.signal)
}

/** {@link updateServer} with another installation, for its tests. */
export async function updateWith(link: TabletLink, install: (host: string) => Promise<void>, signal?: AbortSignal): Promise<Hello> {
  let before = link.status()
  if (before.state !== "connected") throw new Error("the link is not connected")
  // From a listener: the status signal has a new value only later.
  let left = false
  let stopWatch = link.onStatus(s => void (left = s.state === "idle"))
  try {
    await install(before.host)
  } finally {
    stopWatch()
  }
  signal?.throwIfAborted()
  let disconnected = () => new SetupError("start", "the link was disconnected during the update")
  if (left) throw disconnected()

  link.disconnect()
  let next = Promise.withResolvers<Hello>()
  let off = link.onStatus(s => {
    if (s.state === "connected") {
      if (s.hello.server === SERVER_VERSION) next.resolve(s.hello)
      else next.reject(new SetupError("start", `the tablet still runs server ${s.hello.server}`))
    } else if (s.state === "error") next.reject(new SetupError("start", s.message))
    else if (s.state === "idle") next.reject(disconnected())
  })
  let abort = () => next.reject(signal!.reason)
  signal?.addEventListener("abort", abort)
  link.connect()
  try {
    return await next.promise
  } finally {
    signal?.removeEventListener("abort", abort)
    off()
  }
}
