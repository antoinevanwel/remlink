/**
 * Connects to the tablet, gets the input and sends images.
 * @module
 */

// The link to the tablet: one SSH session running the server
// (device/run.sh), its stdout carrying pen and touch frames and its stdin
// images (docs/protocol.md). Hosts are tried in order (e.g. USB first, then
// WiFi); a dropped link is retried until disconnect() is called.
//
// The caller supplies `spawn`, which starts the session (`ssh`, or a fake
// in tests: remlink/testing); status changes go to onStatus listeners.

import pkg from "../package.json" with { type: "json" }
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

/** The process of a session, usually `ssh`. */
export interface ServerProcess {
  /** Goes to the server: the frames of the computer. */
  stdin: WritableStream<Uint8Array>
  /** Comes from the server: only frames. */
  stdout: ReadableStream<Uint8Array>
  /** Comes from `ssh`, the launcher and the server: log lines. */
  stderr: ReadableStream<Uint8Array>
  /** Stops the process immediately. */
  kill(): void
  /** Resolves when the process stops. */
  status(): Promise<{ code: number | null; signal?: string | null }>
}

/** What {@link Spawn} must start: `command` on `host`. */
export type SpawnTarget = {
  /** The SSH destination. It is one of the `hosts` of the link. */
  host: string
  /** The path of the launcher on the tablet. It is the `remoteCommand` of the link. */
  command: string
  /** The arguments for `ssh`: the options, then `host`, then `command`. */
  sshArgs: string[]
}

/**
 * Starts a session on the tablet, usually with `ssh ...target.sshArgs`. It can
 * throw an error, for example when `ssh` is not installed. The link then uses
 * the message as the error of that host.
 */
export type Spawn = (target: SpawnTarget) => ServerProcess

/**
 * The status of a link. In the `error` state, the link tries again after 3 s.
 *
 * `installing` occurs only with the option `install` of the link. The `code`
 * `"not-installed"` tells that a tablet answered, but does not have the server
 * of this version. Other errors have no code.
 *
 * In the `idle` state, the link does not connect until you call `connect()`. The
 * `reason` `"power-button"` tells that the user ended the session with the power
 * button of the tablet.
 */
export type LinkStatus =
  | { state: "idle"; reason?: "power-button" }
  | { state: "connecting"; host: string }
  | { state: "installing"; host: string }
  | { state: "connected"; host: string; hello: Hello }
  | { state: "error"; message: string; code?: "not-installed" }

/** The options of {@link createLink}. */
export type LinkOptions = {
  /** Returns the SSH destinations. The link tries them in order at each connection. */
  hosts: () => string[]
  /** Starts a session on the tablet. */
  spawn: Spawn
  /**
   * The path of the launcher on the tablet. The default is {@link REMOTE_RUN},
   * where `device/deploy.sh` and `installServer` of `remlink/solidrt` put it.
   */
  remoteCommand?: string
  /** Gets the log lines of the server. The default is `console.log`. */
  log?: (line: string) => void
  /**
   * Installs the server on `host`, if the tablet does not have it. The link
   * then connects. In a SolidRT app, use `installServer` of `remlink/solidrt`.
   *
   * The link calls this one time for each host after `connect()`, and again
   * only after a connection. If the promise rejects, the link shows the message
   * in its status. `disconnect()` and `dispose()` abort `signal`.
   */
  install?: (host: string, signal: AbortSignal) => Promise<void>
  /**
   * Tells your user how to install the server, for example "run `myapp
   * tablet-setup`". The link adds it to the error when the tablet has no
   * server.
   */
  installHint?: string
}

/**
 * Where the server draws the ink: on the full screen (`true`), nowhere
 * (`false`), or only in these rectangles.
 */
export type InkArea = boolean | Rect[]

/** A link to the tablet. {@link createLink} makes it and shows its members. */
export type Link = ReturnType<typeof createLink>

/** The USB address of each reMarkable, for the `root` user. */
export const USB_HOST = "root@10.11.99.1"
/**
 * The path of the launcher on the tablet. It is the default of `remoteCommand`.
 *
 * Each version of remlink has a folder of its own. Thus an app always starts the
 * server that it was built with, also when a different app on the same tablet
 * uses a different version.
 */
export const REMOTE_RUN: string = `/home/root/remlink/${pkg.version}/run.sh`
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

/** How the try of one host ended. `missing`: the tablet answered, but has no server of this version. */
type Attempt = { connected: boolean; missing?: boolean; error?: string }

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

/**
 * Calls every listener with `value`. An error in one is the app's: it is
 * reported, and neither the other listeners nor the link suffer from it.
 */
function notify<T>(name: string, listeners: Set<(value: T) => void>, value: T) {
  for (let l of listeners) {
    try {
      l(value)
    } catch (e) {
      console.error(`remlink: an ${name} listener failed:`, e)
    }
  }
}

/**
 * Makes a link to the tablet. The link does not connect until you call
 * `connect()`. Each `on...` method returns a function that removes the listener.
 */
export function createLink(options: LinkOptions) {
  let remoteCommand = options.remoteCommand ?? REMOTE_RUN
  let log = options.log ?? ((line: string) => console.log(`[tablet] ${line}`))
  let status: LinkStatus = { state: "idle" }
  let statusListeners = new Set<(status: LinkStatus) => void>()
  let penListeners = new Set<(samples: PenSample[]) => void>()
  let touchListeners = new Set<(samples: TouchSample[]) => void>()
  let helloListeners = new Set<(hello: Hello) => void>()
  let wanted = false
  let disposed = false
  // Each connect() starts a new run; a run left over from before a
  // disconnect() sees its id is stale and stops, so two never overlap.
  let runId = 0
  // Stops the installation in progress, when the run that started it ends.
  let installation: AbortController | null = null
  // The newest session. One that disconnect() has told to quit may still be
  // winding down beside it: each keeps to its own process and ACKs.
  let session: Session | null = null
  let seq = 0
  // Kept here, not in the session: a new server starts with ink everywhere.
  let ink: InkArea = true
  let inkFrame = () => (Array.isArray(ink) ? encodeSetInk(ink.length > 0, ink) : encodeSetInk(ink))

  function setStatus(next: LinkStatus) {
    status = next
    notify("onStatus", statusListeners, next)
  }

  /**
   * Ends what a session leaves on the screen for the listeners: its server
   * will send no last samples any more.
   */
  function release(s: Session) {
    let lifts = Array.from(s.contacts.values(), (c): TouchSample => ({ ...c, pressure: 0, size: 0, touching: false, cancelled: true }))
    s.contacts.clear()
    if (lifts.length) notify("onTouch", touchListeners, lifts)
    let pen = s.pen
    s.pen = null
    if (pen && (pen.touching || pen.inRange)) {
      notify("onPen", penListeners, [{ ...pen, pressure: 0, touching: false, inRange: false, cancelled: true }])
    }
  }

  /**
   * Gives up the run and its session, whose server quits by itself or is told
   * to. An `ssh` that does not end with it is killed.
   */
  function stop(next: LinkStatus) {
    wanted = false
    runId++
    installation?.abort(new Error("the link was disconnected"))
    let leaving = session
    if (leaving) {
      release(leaving)
      setTimeout(() => leaving.proc.kill(), BYE_GRACE_MS)
    }
    setStatus(next)
  }

  /** Runs one SSH session on `host`, to its end. `live` turns false when the run is given up. */
  async function attempt(host: string, live: () => boolean): Promise<Attempt> {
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
        notify("onHello", helloListeners, f)
      } else if (f.type === "pen") {
        mine.pen = f.samples.at(-1) ?? mine.pen
        notify("onPen", penListeners, f.samples)
      } else if (f.type === "touch") {
        for (let s of f.samples) s.touching ? mine.contacts.set(s.id, s) : mine.contacts.delete(s.id)
        notify("onTouch", touchListeners, f.samples)
      } else if (f.type === "power") {
        // The server is ending the session, as the user asked: connecting
        // again would take the screen back.
        stop({ state: "idle", reason: "power-button" })
      }
    }
    let failure: string | undefined // of the stream itself: not the server's frames
    try {
      let decoder = new FrameDecoder()
      let reader = proc.stdout.getReader()
      for (;;) {
        let { value, done } = await reader.read()
        if (done || !value) break
        for (let f of decoder.push(value)) dispatch(f)
      }
    } catch (e) {
      // Nothing after it can be read, and ssh would not end by itself: a
      // server that has had no PING yet waits for one for ever.
      failure = e instanceof Error ? e.message : String(e)
      log(failure)
      proc.kill()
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
    // The code of a shell that does not find the launcher, and of a launcher
    // that does not find the server (run.sh). Not the text: a server that does
    // not find a library, after a firmware update, is there.
    if (exit.code === 127) {
      return { connected: false, missing: true, error: `${host}: remlink server not installed on the tablet${options.installHint ? `: ${options.installHint}` : ""}` }
    }
    return { connected: false, error: `${host}: ${failure || lastLine || `ssh exited with ${exit.code ?? exit.signal}`}` }
  }

  /** Installs the server on `host`. Returns why it failed, or null. */
  async function install(host: string): Promise<string | null> {
    let mine = (installation = new AbortController())
    setStatus({ state: "installing", host })
    try {
      await options.install!(host, mine.signal)
      return null
    } catch (e) {
      return `${host}: ${e instanceof Error ? e.message : e}`
    } finally {
      if (installation === mine) installation = null
    }
  }

  async function loop(id: number) {
    let live = () => wanted && id === runId
    // The hosts where an installation was tried, and why it failed: once is
    // enough, or a full tablet gets the files again every 3 s.
    let installs = new Map<string, string | null>()
    while (live()) {
      let errors: string[] = []
      let missing = false
      for (let host of options.hosts()) {
        if (!live()) return
        setStatus({ state: "connecting", host })
        let r = await attempt(host, live)
        if (!live()) break
        if (r.missing && options.install && !installs.has(host)) {
          let failed = await install(host)
          if (!live()) break
          installs.set(host, failed)
          if (!failed) {
            setStatus({ state: "connecting", host })
            r = await attempt(host, live)
            if (!live()) break
          }
        }
        if (r.connected) {
          installs.clear()
          // The link dropped: say so, then start over from the first host.
          errors = [`${host}: connection lost`]
          break
        }
        if (r.missing) missing = true
        let error = (r.missing && installs.get(host)) || r.error
        if (error) errors.push(error)
      }
      if (!live()) break
      if (errors.length) setStatus({ state: "error", message: errors.join("; "), ...(missing && { code: "not-installed" }) })
      await new Promise<void>(r => setTimeout(() => r(), RETRY_MS))
    }
    if (id === runId) setStatus({ state: "idle" })
  }

  /**
   * Sends an image to `rect`. Only that rectangle changes.
   *
   * `data` is 8-bit gray, one byte for each pixel: 0 is black, 255 is white.
   * `encoding` tells how `data` is compressed.
   *
   * Resolves to `true` when the tablet has drawn the image. Resolves to
   * `false` when there is no link or when the link drops first. In that case,
   * send the area again later. The tablet can have drawn the image also when
   * the result is `false`, because the answer can get lost. The promise never
   * rejects.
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
    /** Returns the current status. */
    status: () => status,
    /** Tells if the state is `connected`. */
    isConnected: () => status.state === "connected",
    /** Calls `fn` with each new status. */
    onStatus(fn: (status: LinkStatus) => void) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    /**
     * Calls `fn` with each batch of pen samples.
     *
     * If the session ends while the pen is on or near the screen, `fn` gets one
     * more sample. That sample has `cancelled` set, and `touching` and `inRange`
     * are `false`. Thus each stroke has an end.
     */
    onPen(fn: (samples: PenSample[]) => void) {
      penListeners.add(fn)
      return () => penListeners.delete(fn)
    },
    /**
     * Calls `fn` with each batch of touch samples. A hand that rests on the
     * screen also gives samples. Use `PalmFilter` to remove them.
     *
     * If the session ends while a contact is down, the contact gets a last
     * sample with `cancelled` set. The finger did not lift, so this is not a tap.
     */
    onTouch(fn: (samples: TouchSample[]) => void) {
      touchListeners.add(fn)
      return () => touchListeners.delete(fn)
    },
    /** Calls `fn` after each connection. The screen is then blank, so send the page here. */
    onHello(fn: (hello: Hello) => void) {
      helloListeners.add(fn)
      return () => helloListeners.delete(fn)
    },
    /**
     * Connects. If the link drops, it connects again until you stop it, or
     * until the user presses the power button of the tablet. After `dispose()`,
     * it does nothing.
     */
    connect() {
      if (wanted || disposed) return
      wanted = true
      loop(++runId)
    },
    /**
     * Tells the server to quit. The tablet's own UI comes back. If `ssh` does
     * not stop, the link kills it.
     */
    disconnect() {
      let leaving = session
      stop({ state: "idle" })
      leaving?.writer.write(encodeBye()).catch(() => {})
    },
    /**
     * Kills the session immediately. It does not tell the server to quit
     * first. Use it for teardown: the link does not connect again.
     */
    dispose() {
      disposed = true
      wanted = false
      runId++
      installation?.abort(new Error("the link was disposed"))
      session?.proc.kill()
      if (status.state !== "idle") setStatus({ state: "idle" })
    },
    /**
     * Sets where the server draws the ink: on the full screen (`true`, the
     * default), nowhere (`false`), or only in a list of rectangles.
     *
     * With rectangles, the server draws a stroke only if it starts in a
     * rectangle. It draws only the parts that stay in the rectangles. `onPen`
     * always gets all samples.
     *
     * You can call this at any time. The link keeps the setting and sends it
     * to each server. A server with a `proto` before 3 does not know
     * rectangles, and draws on the full screen.
     */
    setInk(area: InkArea) {
      ink = Array.isArray(area) ? area.map(r => ({ ...r })) : area
      if (session && status.state === "connected") session.writer.write(inkFrame()).catch(() => {})
    },
    /**
     * Makes the screen white. Resolves to `true` when the command is sent,
     * because the server does not acknowledge it. Resolves to `false` when
     * there is no link.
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
    /**
     * Sends an image to the full screen. `zlibGray` is gray, compressed with
     * zlib. Resolves to the same values as `sendImage`.
     */
    sendPage: (zlibGray: Uint8Array, width: number, height: number, waveform: Waveform = WAVEFORM.AUTO) =>
      sendImage({ x: 0, y: 0, w: width, h: height }, zlibGray, ENCODING.ZLIB, waveform),
  }
}
