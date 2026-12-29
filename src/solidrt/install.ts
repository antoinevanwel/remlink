// Installs the server on the tablet from the app itself: what
// device/deploy.sh does, for a phone or a computer without a shell. Keep the
// two the same. The server and its launcher are in the package
// (server-files.tsx).

import type { Session } from "flux:ssh"
import { REMOTE_RUN } from "../link.ts"
import { SERVER_FILES } from "./server-files.tsx"
import { SetupError } from "./setup-error.ts"
import { openSession, type SshOptionsFor } from "./ssh.ts"

/** The options of {@link installServer}. */
export type InstallOptions = {
  /**
   * The path of the launcher on the tablet, the same as the `remoteCommand`
   * of the link. It must be an absolute path in a directory, without spaces
   * and quotes. The server goes in the same directory. The default is
   * `REMOTE_RUN` of `remlink/link`, a directory for this version of remlink.
   */
  remoteCommand?: string
  /**
   * Stops the installation. The promise then rejects with the reason of the
   * signal.
   */
  signal?: AbortSignal
}

// The link gives the path to the shell of the tablet as it is: take only what
// that shell does not change, so that the link can start what is installed.
const PLAIN_PATH = /^(\/[\w.+-]+){2,}$/

async function run(session: Session, line: string, stdin?: Uint8Array) {
  let { success, code, signal, stderr } = await session.command(line, { stdin }).output()
  if (!success) throw new SetupError("copy", `could not install the server: ${String(stderr).trim() || `exit ${code ?? signal}`}`)
}

/**
 * Installs the server of this version of remlink on the tablet. The server is a
 * part of the app, so this does not need the internet. It does not need an `ssh`
 * program, so it also works on iOS and Android.
 *
 * Give it to the link as the option `install`. The link then installs the server
 * when the tablet does not have it:
 *
 * ```ts
 * install: (host, signal) => installServer(host, ssh, { signal })
 * ```
 *
 * `host` and `ssh` are the same as for the link and {@link spawnSsh}. The
 * promise rejects with an `SshError` of `flux:ssh` if the login fails or the
 * connection drops, and with a {@link SetupError} if the tablet does not take
 * the files. Then nothing on the tablet has changed.
 *
 * Each version has a directory of its own, so this does not change the server of
 * a different app. If the tablet has this version already, the function replaces
 * it. A session that runs continues.
 */
export async function installServer(host: string, ssh: SshOptionsFor, options: InstallOptions = {}): Promise<void> {
  return installFiles(host, ssh, SERVER_FILES, options)
}

/** Puts `files` on the tablet: {@link installServer}, and its tests. */
export async function installFiles(
  host: string,
  ssh: SshOptionsFor,
  files: { server: Uint8Array; launcher: Uint8Array },
  { remoteCommand = REMOTE_RUN, signal }: InstallOptions = {},
): Promise<void> {
  if (!PLAIN_PATH.test(remoteCommand)) throw new TypeError(`remoteCommand must be a plain absolute path: ${remoteCommand}`)
  // A launcher that is wrong on the tablet is not a missing one: the link would
  // not install it again.
  for (let bytes of [files.server, files.launcher]) {
    if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error("the app does not contain the files of the remlink server: its bundler did not embed them")
  }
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
