// Installs the server on the tablet from the app itself: what
// device/deploy.sh does, for a phone or a computer without a shell. Keep the
// two the same.

import type { Session } from "flux:ssh"
import { version } from "../../package.json"
import { REMOTE_RUN } from "../link.ts"
import { openSession, type SshOptionsFor } from "./ssh.ts"

/**
 * The version of the server that {@link installServer} installs. The tablet
 * has a different version if `hello.server` is not the same.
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
   * The URL of the directory with `remlink-server` and `run.sh`. The default
   * is the GitHub Release of {@link SERVER_VERSION}.
   */
  releaseUrl?: string
  /**
   * Stops the installation. The promise then rejects with the reason of the
   * signal. The download has no other time limit.
   */
  signal?: AbortSignal
}

// The link gives the path to the shell of the tablet as it is: take only what
// that shell does not change, so that the link can start what is installed.
const PLAIN_PATH = /^(\/[\w.+-]+){2,}$/
const RELEASE_URL = `https://github.com/antoinevanwel/remlink/releases/download/v${SERVER_VERSION}`

async function download(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  let response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`could not download ${url}: HTTP ${response.status}`)
  return response.bytes()
}

async function run(session: Session, line: string, stdin?: Uint8Array) {
  let { success, code, signal, stderr } = await session.command(line, { stdin }).output()
  if (!success) throw new Error(`could not install the server: ${String(stderr).trim() || `exit ${code ?? signal}`}`)
}

/**
 * Installs the server on the tablet, or updates it. The app must have access
 * to the internet and to the tablet. It does not need an `ssh` program, so it
 * can also do this on iOS and Android.
 *
 * `host` and `ssh` are the same as for the link and {@link spawnSsh}. The
 * promise rejects if a download, the login or a copy fails. The tablet then
 * keeps the server that it had.
 *
 * You can call the function during a session. The new server starts at the
 * next connection.
 */
export async function installServer(host: string, ssh: SshOptionsFor, options: InstallOptions = {}): Promise<void> {
  let { remoteCommand = REMOTE_RUN, releaseUrl = RELEASE_URL, signal } = options
  if (!PLAIN_PATH.test(remoteCommand)) throw new TypeError(`remoteCommand must be a plain absolute path: ${remoteCommand}`)
  // Before the login: without a download there is nothing to do on the tablet.
  let [server, launcher] = await Promise.all([download(`${releaseUrl}/remlink-server`, signal), download(`${releaseUrl}/run.sh`, signal)])

  let session = await openSession(host, ssh, signal)
  let abort = () => session.close()
  signal?.addEventListener("abort", abort)
  try {
    signal?.throwIfAborted()
    let dir = remoteCommand.slice(0, remoteCommand.lastIndexOf("/"))
    let binary = `${dir}/remlink-server`
    await run(session, `mkdir -p ${dir}`)
    await run(session, `cat > ${binary}.new || { rm -f ${binary}.new; exit 1; }`, server)
    await run(session, `cat > ${remoteCommand}.new || { rm -f ${remoteCommand}.new; exit 1; }`, launcher)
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
