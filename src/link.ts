// The link to the tablet: one SSH session running the agent
// (device/run.sh), its stdout carrying pen frames and its stdin images
// (docs/protocol.md). Hosts are tried in order (e.g. USB first, then WiFi);
// a dropped link is retried until disconnect() is called.
//
// The caller supplies `spawn`, which starts `ssh` with the given arguments;
// status changes go to onStatus listeners.

import { FrameDecoder, encodeBye, encodeClear, encodeImage, encodePing, ENCODING, WAVEFORM, type Encoding, type Waveform, type Hello, type PenSample, type Rect } from "./protocol.ts"

/** A running `ssh` child process, as the host runtime spawns it. */
export interface AgentProcess {
  stdin: WritableStream<Uint8Array>
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  kill(): void
  /** Resolves when the process exits. */
  status(): Promise<{ code: number | null; signal?: string | null }>
}

/**
 * Starts `ssh` with `args`. May throw (e.g. ssh is not installed): the
 * message becomes that host's error.
 */
export type Spawn = (args: string[]) => AgentProcess

export type LinkStatus =
  | { state: "idle" }
  | { state: "connecting"; host: string }
  | { state: "connected"; host: string; hello: Hello }
  | { state: "error"; message: string }

export type LinkOptions = {
  /** SSH destinations, tried in order on every (re)connect. */
  hosts: () => string[]
  spawn: Spawn
  /** Where device/deploy.sh puts the launcher. */
  remoteCommand?: string
  /** The agent's own log lines (its stderr, filtered). Default: console.log. */
  log?: (line: string) => void
}

export type Link = ReturnType<typeof createLink>

/** The address a reMarkable always has over USB (its root user, when SSH keys are set up). */
export const USB_HOST = "root@10.11.99.1"
export const REMOTE_RUN = "/home/root/remlink/run.sh"
// run.sh may wait for a previous session to restore the stock UI and for
// that UI to settle before it can start the agent: allow for it.
const HELLO_TIMEOUT_MS = 60000
const PING_MS = 2000
const RETRY_MS = 3000
// The agent's components that log something worth seeing on the PC side.
const AGENT_LOG = /remlink-agent|Wire:|PenReader:|EpaperMode:|InputGrab:|run\.sh:/

export function createLink(options: LinkOptions) {
  let remoteCommand = options.remoteCommand ?? REMOTE_RUN
  let log = options.log ?? ((line: string) => console.log(`[tablet] ${line}`))
  let status: LinkStatus = { state: "idle" }
  let statusListeners = new Set<(status: LinkStatus) => void>()
  let penListeners = new Set<(samples: PenSample[]) => void>()
  let helloListeners = new Set<(hello: Hello) => void>()
  let wanted = false
  // Each connect() starts a new run; a run left over from before a
  // disconnect() sees its id is stale and stops, so two never overlap.
  let runId = 0
  let child: AgentProcess | null = null
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null
  let seq = 0
  let acks = new Map<number, () => void>()

  function setStatus(next: LinkStatus) {
    status = next
    for (let l of statusListeners) l(next)
  }

  async function attempt(host: string): Promise<{ connected: boolean; error?: string }> {
    let args = ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=3", "-o", "ServerAliveInterval=2", "-o", "ServerAliveCountMax=3", host, remoteCommand]
    let proc: AgentProcess
    try {
      proc = options.spawn(args)
    } catch (e) {
      return { connected: false, error: `${host}: ${e instanceof Error ? e.message : e}` }
    }
    child = proc
    writer = proc.stdin.getWriter()

    let stderrTail = ""
    ;(async () => {
      let dec = new TextDecoder()
      let reader = proc.stderr.getReader()
      for (;;) {
        let { value, done } = await reader.read()
        if (done) break
        let text = dec.decode(value)
        stderrTail = (stderrTail + text).slice(-2000)
        for (let line of text.split("\n")) if (AGENT_LOG.test(line)) log(line.trim())
      }
    })()

    let decoder = new FrameDecoder()
    let gotHello = false
    let pinger = setInterval(() => {
      if (gotHello) writer?.write(encodePing()).catch(() => {})
    }, PING_MS)
    let helloTimer = setTimeout(() => {
      if (!gotHello) proc.kill()
    }, HELLO_TIMEOUT_MS)
    try {
      let reader = proc.stdout.getReader()
      for (;;) {
        let { value, done } = await reader.read()
        if (done || !value) break
        for (let f of decoder.push(value)) {
          if (f.type === "hello") {
            gotHello = true
            clearTimeout(helloTimer)
            setStatus({ state: "connected", host, hello: f })
            for (let l of helloListeners) l(f)
          } else if (f.type === "pen") {
            for (let l of penListeners) l(f.samples)
          } else if (f.type === "ack") {
            acks.get(f.seq)?.()
            acks.delete(f.seq)
          }
        }
      }
    } catch (e) {
      stderrTail += `\n${e}`
    } finally {
      clearTimeout(helloTimer)
      clearInterval(pinger)
    }
    let exit = await proc.status()
    child = null
    writer = null
    for (let resolve of acks.values()) resolve()
    acks.clear()
    if (gotHello) return { connected: true }
    let lastLine = stderrTail.trim().split("\n").filter(Boolean).pop() ?? ""
    let error =
      exit.code === 127 || /No such file|not found/.test(lastLine)
        ? "agent not installed on the tablet: run `bun run device:deploy`"
        : lastLine || `ssh exited with ${exit.code ?? exit.signal}`
    return { connected: false, error: `${host}: ${error}` }
  }

  async function loop(id: number) {
    let live = () => wanted && id === runId
    while (live()) {
      let errors: string[] = []
      for (let host of options.hosts()) {
        if (!live()) return
        setStatus({ state: "connecting", host })
        let r = await attempt(host)
        if (!live()) break
        if (r.connected) {
          errors = []
          break // the link dropped: start over from the first host
        }
        if (r.error) errors.push(r.error)
      }
      if (!live()) break
      if (errors.length) setStatus({ state: "error", message: errors.join("; ") })
      await new Promise<void>(r => setTimeout(() => r(), RETRY_MS))
    }
    if (id === runId) setStatus({ state: "idle" })
  }

  function send(bytes: Uint8Array): Promise<void> {
    if (!writer) return Promise.reject(new Error("not connected"))
    return writer.write(bytes)
  }

  /**
   * Replaces `rect` of the screen with `data` (w*h bytes of 8-bit gray, 0
   * black, 255 white, encoded as `encoding` says) and resolves when the
   * tablet has drawn it. Only that rectangle is refreshed, with `waveform`.
   */
  async function sendImage(rect: Rect, data: Uint8Array, encoding: Encoding, waveform: Waveform = WAVEFORM.AUTO): Promise<void> {
    let s = ++seq
    let applied = new Promise<void>(resolve => acks.set(s, resolve))
    await send(encodeImage(s, rect, data, encoding, waveform))
    await applied
  }

  return {
    status: () => status,
    isConnected: () => status.state === "connected",
    onStatus(fn: (status: LinkStatus) => void) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    onPen(fn: (samples: PenSample[]) => void) {
      penListeners.add(fn)
      return () => penListeners.delete(fn)
    },
    onHello(fn: (hello: Hello) => void) {
      helloListeners.add(fn)
      return () => helloListeners.delete(fn)
    },
    connect() {
      if (wanted) return
      wanted = true
      loop(++runId)
    },
    /** Asks the agent to quit (it restores the tablet's own UI), killing ssh if it lingers. */
    disconnect() {
      wanted = false
      runId++
      setStatus({ state: "idle" })
      let proc = child
      if (!proc) return
      send(encodeBye()).catch(() => {})
      setTimeout(() => proc.kill(), 1500)
    },
    /** Stops at once, without the BYE handshake; for teardown. */
    dispose() {
      wanted = false
      runId++
      child?.kill()
    },
    clear: () => send(encodeClear()),
    sendImage,
    /** Sends a full-screen page (zlib gray) and resolves when the tablet has drawn it. */
    sendPage: (zlibGray: Uint8Array, width: number, height: number) =>
      sendImage({ x: 0, y: 0, w: width, h: height }, zlibGray, ENCODING.ZLIB),
  }
}
