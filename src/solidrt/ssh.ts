// The session with the tablet over flux:ssh, the SSH client in the SolidRT
// runtime: for the platforms without an `ssh` program (iOS, Android), and for
// an app that does not want to depend on one.
//
// flux:ssh is loaded at the first connection, not at the import of this
// module: a runtime can be built without it.

import type { AlgorithmLists, Auth, HostKey, HostKeyPin, RemoteChild, Session } from "flux:ssh"
import type { ServerProcess, Spawn, SpawnTarget } from "../link.ts"

/** The options of {@link spawnSsh}. */
export type SshOptions = {
  /** How the app logs in: usually `{ privateKey }`, with the text of the key. */
  auth: Auth | Auth[]
  /**
   * The host key of the tablet, as `session.hostKey` of `flux:ssh` gives it.
   * A function gets the key and returns `true` to accept it. The link calls
   * the function at each connection, so use it only for a check that needs no
   * user.
   */
  hostKey: HostKeyPin | HostKeyPin[] | ((key: HostKey) => boolean | Promise<boolean>)
  /** The SSH port. The default is 22. */
  port?: number
  /** The time for the connection and the login, in ms. The default is 5000. */
  timeoutMs?: number
  /** The algorithms to offer. The default is `defaultAlgorithms` of `flux:ssh`. */
  algorithms?: Partial<AlgorithmLists>
}

const DEFAULT_USER = "root"
// The handshake and the login are in it: a phone needs longer for them than
// the 3 s that `ssh` gets for its connection.
const LOGIN_TIMEOUT_MS = 5000
// As the options that the link gives to `ssh`: a dead link is found in 8 s.
const KEEP_ALIVE = { intervalMs: 2000, maxMissed: 3 }
// What `ssh` exits with when it fails itself, not the program it runs.
const SSH_FAILED = { code: 255 }

/**
 * The options for a host, or a function that gives them, for example from
 * files. The link calls the function at each connection, so do not wait for
 * the user in it.
 */
export type SshOptionsFor = SshOptions | ((host: string) => SshOptions | Promise<SshOptions>)

/** Logs in on `host` (`user@address` or `address`). */
export async function openSession(host: string, options: SshOptionsFor, signal?: AbortSignal): Promise<Session> {
  if (!Flux.capabilities.includes("ssh")) throw new Error("this SolidRT runtime has no flux:ssh")
  let { connect } = await import("flux:ssh")
  // The app's function can take for ever: connect() has the signal, it does not.
  let aborted = Promise.withResolvers<never>()
  aborted.promise.catch(() => {})
  signal?.addEventListener("abort", () => aborted.reject(signal.reason), { once: true })
  signal?.throwIfAborted()
  let { auth, hostKey, port, timeoutMs = LOGIN_TIMEOUT_MS, algorithms } =
    typeof options === "function" ? await Promise.race([options(host), aborted.promise]) : options
  let at = host.lastIndexOf("@")
  return connect(host.slice(at + 1), {
    username: at < 0 ? DEFAULT_USER : host.slice(0, at),
    auth,
    hostKey,
    port,
    timeoutMs,
    algorithms,
    keepAlive: KEEP_ALIVE,
    signal,
  })
}

/**
 * Starts sessions with `flux:ssh`, the SSH client of the SolidRT runtime. The
 * app does not need an `ssh` program, so it can also connect on iOS and
 * Android. Give the result to {@link createTabletLink} as `spawn`.
 *
 * `~/.ssh/config` has no effect. A host is `user@address` or `address`. The
 * default user is `root`.
 *
 * Give a function to read the options at each connection, for example from
 * files.
 *
 * If you call the result yourself, read `stdout` and `stderr` to the end.
 * `status()` waits for that.
 */
export function spawnSsh(options: SshOptionsFor): Spawn {
  return target => start(target, options)
}

function start(target: SpawnTarget, options: SshOptionsFor): ServerProcess {
  let login = new AbortController()
  let session: Session | undefined
  let killed = false

  async function open(): Promise<RemoteChild> {
    session = await openSession(target.host, options, login.signal)
    // The abort does nothing when it comes just after the login.
    if (killed) throw new Error("killed")
    return session.command(target.command).spawn()
  }
  let child = open()

  /** The child's output; it ends when the session does. */
  function output(name: "stdout" | "stderr") {
    let ended = Promise.withResolvers<void>()
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          reader ??= (await child)[name].getReader()
          let { value } = await reader.read()
          if (value) return controller.enqueue(value)
        } catch (e) {
          // As `ssh` does: why it failed is a line on stderr.
          if (name === "stderr" && !killed) controller.enqueue(new TextEncoder().encode(`${e instanceof Error ? e.message : e}\n`))
        }
        controller.close()
        ended.resolve()
      },
      cancel(reason) {
        ended.resolve()
        return reader?.cancel(reason)
      },
    })
    return { stream, ended: ended.promise }
  }
  let stdout = output("stdout")
  let stderr = output("stderr")

  /** Waits for the end of the launcher or of the session, and closes the session. */
  async function finish() {
    try {
      let status = (await child).status().catch(() => SSH_FAILED)
      // The status can be there before the last output has been read.
      await Promise.race([session!.closed, Promise.all([status, stdout.ended, stderr.ended])])
      return await status
    } catch {
      return SSH_FAILED
    } finally {
      session?.close()
    }
  }
  let finished = finish()

  let stdin: WritableStreamDefaultWriter<string | Uint8Array> | undefined
  return {
    stdin: new WritableStream<Uint8Array>({
      async write(chunk) {
        stdin ??= (await child).stdin.getWriter()
        await stdin.write(chunk)
      },
      async close() {
        await (stdin ?? (await child).stdin).close()
      },
    }),
    stdout: stdout.stream,
    stderr: stderr.stream,
    kill() {
      killed = true
      login.abort()
      // Not the child's kill(): that sends SIGKILL to the launcher, which then
      // never brings the tablet's own UI back. When the session closes, the
      // server reads the end of its stdin and quits, and the launcher goes on.
      session?.close()
    },
    status: () => finished,
  }
}
