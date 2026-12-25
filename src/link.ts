// The link to the tablet: one SSH session running the server
// (device/run.sh), its stdout carrying pen and touch frames and its stdin
// images (docs/protocol.md). Hosts are tried in order (e.g. USB first, then
// WiFi); a dropped link is retried until disconnect() is called.
//
// The caller supplies `spawn`, which starts the session (`ssh`, or a fake
// in tests: remlink/testing); status changes go to onStatus listeners.

import {
  FrameDecoder,
  encodeBye,
  encodeClear,
  encodeImage,
  encodePing,
  encodeSetInk,
  ENCODING,
  WAVEFORM,
  type DeviceFrame,
  type Encoding,
  type Hello,
  type PenSample,
  type Rect,
  type TouchSample,
  type Waveform,
} from "./protocol.ts"

/** A running `ssh` child process, as the host runtime spawns it. */
export interface ServerProcess {
  stdin: WritableStream<Uint8Array>
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  kill(): void
  /** Resolves when the process exits. */
  status(): Promise<{ code: number | null; signal?: string | null }>
}

/** What a Spawn is asked to start: `command` run on `host`. */
export type SpawnTarget = {
  /** The SSH destination, one of LinkOptions.hosts. */
  host: string
  /** The launcher on the tablet (LinkOptions.remoteCommand). */
  command: string
  /** The arguments for `ssh` that do it: options, then `host`, then `command`. */
  sshArgs: string[]
}

/**
 * Starts a session on the tablet, usually `ssh ...target.sshArgs`. May
 * throw (e.g. ssh is not installed): the message becomes that host's error.
 */
export type Spawn = (target: SpawnTarget) => ServerProcess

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
  /** The server's own log lines (its stderr, filtered). Default: console.log. */
  log?: (line: string) => void
  /**
   * How the app's user installs the server, added to the error when the
   * tablet has none (e.g. "run `myapp tablet-setup`").
   */
  installHint?: string
}

/**
 * Where the server draws the pen's ink itself: everywhere (true), nowhere
 * (false), or in these rectangles of the screen (see Link.setInk).
 */
export type InkArea = boolean | Rect[]

export type Link = ReturnType<typeof createLink>

/** The address a reMarkable always has over USB (its root user, when SSH keys are set up). */
export const USB_HOST = "root@10.11.99.1"
export const REMOTE_RUN = "/home/root/remlink/run.sh"
// run.sh may wait for a previous session to restore the stock UI and for
// that UI to settle before it can start the server: allow for it.
const HELLO_TIMEOUT_MS = 60000
const PING_MS = 2000
const RETRY_MS = 3000
const BYE_GRACE_MS = 1500
// The server's components that log something worth seeing on the PC side.
const SERVER_LOG = /remlink-server|Wire:|Evdev:|PenReader:|TouchReader:|EpaperMode:|run\.sh:/

/** One SSH session, from its spawn until its process has exited. */
type Session = {
  proc: ServerProcess
  writer: WritableStreamDefaultWriter<Uint8Array>
  /** Images sent and not yet ACKed: seq -> resolve (true: drawn). */
  acks: Map<number, (drawn: boolean) => void>
  /** What the listeners have been told is on the screen: the contacts down, and the pen's last sample. */
  contacts: Map<number, TouchSample>
  pen: PenSample | null
}

/** Calls `onLine` with every line of `stream`. */
async function readLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void) {
  let decoder = new TextDecoder()
  let rest = ""
  let reader = stream.getReader()
  for (;;) {
    let { value, done } = await reader.read()
    if (done) break
    let lines = (rest + decoder.decode(value, { stream: true })).split("\n")
    rest = lines.pop() ?? ""
    for (let line of lines) onLine(line)
  }
  if (rest) onLine(rest)
}

export function createLink(options: LinkOptions) {
  let remoteCommand = options.remoteCommand ?? REMOTE_RUN
  let log = options.log ?? ((line: string) => console.log(`[tablet] ${line}`))
  let status: LinkStatus = { state: "idle" }
  let statusListeners = new Set<(status: LinkStatus) => void>()
  let penListeners = new Set<(samples: PenSample[]) => void>()
  let touchListeners = new Set<(samples: TouchSample[]) => void>()
  let helloListeners = new Set<(hello: Hello) => void>()
  let wanted = false
  // Each connect() starts a new run; a run left over from before a
  // disconnect() sees its id is stale and stops, so two never overlap.
  let runId = 0
  // The newest session. One that disconnect() has told to quit may still be
  // winding down beside it: each keeps to its own process and ACKs.
  let session: Session | null = null
  let seq = 0
  // Kept here, not in the session: a new server starts with ink everywhere.
  let ink: InkArea = true
  let inkFrame = () => (Array.isArray(ink) ? encodeSetInk(ink.length > 0, ink) : encodeSetInk(ink))

  function setStatus(next: LinkStatus) {
    status = next
    for (let l of statusListeners) l(next)
  }

  /**
   * Ends what a session leaves on the screen for the listeners: its server
   * will send no last samples any more.
   */
  function release(s: Session) {
    let lifts = Array.from(s.contacts.values(), (c): TouchSample => ({ ...c, pressure: 0, size: 0, touching: false, cancelled: true }))
    s.contacts.clear()
    if (lifts.length) for (let l of touchListeners) l(lifts)
    let pen = s.pen
    s.pen = null
    if (pen && (pen.touching || pen.inRange)) {
      for (let l of penListeners) l([{ ...pen, pressure: 0, touching: false, inRange: false, cancelled: true }])
    }
  }

  /** Runs one SSH session on `host`, to its end. `live` turns false when disconnect() has given the run up. */
  async function attempt(host: string, live: () => boolean): Promise<{ connected: boolean; error?: string }> {
    let sshArgs = ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=3", "-o", "ServerAliveInterval=2", "-o", "ServerAliveCountMax=3", host, remoteCommand]
    let proc: ServerProcess
    try {
      proc = options.spawn({ host, command: remoteCommand, sshArgs })
    } catch (e) {
      return { connected: false, error: `${host}: ${e instanceof Error ? e.message : e}` }
    }
    let mine: Session = { proc, writer: proc.stdin.getWriter(), acks: new Map(), contacts: new Map(), pen: null }
    session = mine

    let lastLine = "" // of stderr: why ssh or run.sh failed, should they
    readLines(proc.stderr, line => {
      line = line.trim()
      if (line) lastLine = line
      if (SERVER_LOG.test(line)) log(line)
    }).catch(() => {})

    let gotHello = false
    let pinger = setInterval(() => {
      if (gotHello) mine.writer.write(encodePing()).catch(() => {})
    }, PING_MS)
    let helloTimer = setTimeout(() => {
      if (!gotHello) proc.kill()
    }, HELLO_TIMEOUT_MS)
    let dispatch = (f: DeviceFrame) => {
      if (f.type === "ack") {
        mine.acks.get(f.seq)?.(true)
        mine.acks.delete(f.seq)
        return
      }
      // A session told to quit goes on reporting until it has: to nobody.
      if (!live()) return
      if (f.type === "hello") {
        gotHello = true
        clearTimeout(helloTimer)
        if (ink !== true) mine.writer.write(inkFrame()).catch(() => {})
        setStatus({ state: "connected", host, hello: f })
        for (let l of helloListeners) l(f)
      } else if (f.type === "pen") {
        mine.pen = f.samples.at(-1) ?? mine.pen
        for (let l of penListeners) l(f.samples)
      } else if (f.type === "touch") {
        for (let s of f.samples) s.touching ? mine.contacts.set(s.id, s) : mine.contacts.delete(s.id)
        for (let l of touchListeners) l(f.samples)
      }
    }
    try {
      let decoder = new FrameDecoder()
      let reader = proc.stdout.getReader()
      for (;;) {
        let { value, done } = await reader.read()
        if (done || !value) break
        for (let f of decoder.push(value)) dispatch(f)
      }
    } catch (e) {
      lastLine = String(e)
    } finally {
      clearTimeout(helloTimer)
      clearInterval(pinger)
    }
    let exit = await proc.status()
    if (session === mine) session = null
    if (live()) release(mine)
    // No ACK will come now: those waiting for one learn it was not drawn.
    for (let resolve of mine.acks.values()) resolve(false)
    mine.acks.clear()
    if (gotHello) return { connected: true }
    let error =
      exit.code === 127 || /No such file|not found/.test(lastLine)
        ? `remlink server not installed on the tablet${options.installHint ? `: ${options.installHint}` : ""}`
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
        let r = await attempt(host, live)
        if (!live()) break
        if (r.connected) {
          // The link dropped: say so, then start over from the first host.
          errors = [`${host}: connection lost`]
          break
        }
        if (r.error) errors.push(r.error)
      }
      if (!live()) break
      if (errors.length) setStatus({ state: "error", message: errors.join("; ") })
      await new Promise<void>(r => setTimeout(() => r(), RETRY_MS))
    }
    if (id === runId) setStatus({ state: "idle" })
  }

  /**
   * Replaces `rect` of the screen with `data` (w*h bytes of 8-bit gray, 0
   * black, 255 white, encoded as `encoding` says), refreshing only that
   * rectangle, with `waveform`. Resolves true once the tablet has drawn it,
   * false if it will not be: there is no link, or it dropped first. A
   * caller that tracks what the screen shows keeps the area dirty on false.
   * (A drop can also lose the ACK of an image that was drawn, so false
   * means "not known to be drawn".) It never rejects.
   */
  async function sendImage(rect: Rect, data: Uint8Array, encoding: Encoding, waveform: Waveform = WAVEFORM.AUTO): Promise<boolean> {
    let to = session
    if (!to) return false
    let s = ++seq
    let drawn = new Promise<boolean>(resolve => to.acks.set(s, resolve))
    try {
      await to.writer.write(encodeImage(s, rect, data, encoding, waveform))
    } catch {
      // The session's stdin is gone: the link is dropping.
      to.acks.delete(s)
      return false
    }
    return drawn
  }

  return {
    status: () => status,
    isConnected: () => status.state === "connected",
    onStatus(fn: (status: LinkStatus) => void) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    /**
     * The pen. When the link drops or disconnect() is called with the pen on
     * or over the screen, one more sample says it left (not touching, not in
     * range, `cancelled`), so a stroke always ends.
     */
    onPen(fn: (samples: PenSample[]) => void) {
      penListeners.add(fn)
      return () => penListeners.delete(fn)
    },
    /**
     * Fingers on the screen, and a palm resting on it while the pen writes
     * (PalmFilter in remlink/touch tells them apart). A contact still down
     * when the link drops, or at disconnect(), gets a last sample all the
     * same, with `cancelled` set: it ended, but the finger did not lift.
     */
    onTouch(fn: (samples: TouchSample[]) => void) {
      touchListeners.add(fn)
      return () => touchListeners.delete(fn)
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
    /** Asks the server to quit (it restores the tablet's own UI), killing ssh if it lingers. */
    disconnect() {
      wanted = false
      runId++
      let leaving = session
      if (leaving) release(leaving)
      setStatus({ state: "idle" })
      if (!leaving) return
      leaving.writer.write(encodeBye()).catch(() => {})
      setTimeout(() => leaving.proc.kill(), BYE_GRACE_MS)
    },
    /** Stops at once, without the BYE handshake; for teardown. */
    dispose() {
      wanted = false
      runId++
      session?.proc.kill()
    },
    /**
     * Where the server draws the pen's ink itself, for writing without lag:
     * everywhere (true, how a server starts), nowhere (false: the PC alone
     * paints), or in a list of rectangles. With rectangles, a stroke is
     * drawn if it starts inside one, as far as it stays inside them; one
     * that starts elsewhere, on a button of the page, leaves no mark. The
     * pen is reported everywhere all the same. The link keeps the setting:
     * call this at any time, and every server it connects to is told. A
     * server before proto 3 takes rectangles for the whole screen.
     */
    setInk(area: InkArea) {
      ink = Array.isArray(area) ? area.map(r => ({ ...r })) : area
      if (session && status.state === "connected") session.writer.write(inkFrame()).catch(() => {})
    },
    /**
     * Fills the screen with white. Resolves true once the frame is on its
     * way (the server does not ACK it), false when there is no link.
     */
    async clear(waveform: Waveform = WAVEFORM.AUTO): Promise<boolean> {
      if (!session) return false
      try {
        await session.writer.write(encodeClear(waveform))
        return true
      } catch {
        return false
      }
    },
    sendImage,
    /** Sends a full-screen page (zlib gray); resolves as sendImage does. */
    sendPage: (zlibGray: Uint8Array, width: number, height: number, waveform: Waveform = WAVEFORM.AUTO) =>
      sendImage({ x: 0, y: 0, w: width, h: height }, zlibGray, ENCODING.ZLIB, waveform),
  }
}
