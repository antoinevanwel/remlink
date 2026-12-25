// A fake tablet for tests: a Spawn that plays `ssh host run.sh` and the
// server behind it, so an app can be tested against createLink with no
// tablet attached. Each spawn is one session: it greets with HELLO, ACKs the
// images it gets, records every frame the PC sends (decoded), and takes pen
// and touch samples to send back. It speaks the protocol through the codecs
// of remlink/protocol, so it keeps in step with them.
//
//   let tablet = fakeServer()
//   let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
//   link.connect()
//   let session = await tablet.waitForSession()
//   session.pen([{ x: 100, y: 200, touching: true }])
//   await session.waitForFrames(1)   // e.g. the app's answer, an IMAGE
//   session.exit()                   // the link drops

import type { ServerProcess, Spawn, SpawnTarget } from "./link.ts"
import {
  HostFrameDecoder,
  PROTOCOL_VERSION,
  encodeAck,
  encodeHello,
  encodePen,
  encodeTouch,
  type Hello,
  type HostFrame,
  type PenSample,
  type TouchSample,
} from "./protocol.ts"

export {
  HostFrameDecoder,
  encodeAck,
  encodeHello,
  encodePen,
  encodeTouch,
  type HostFrame,
} from "./protocol.ts"

export type FakeServerOptions = {
  /** What HELLO says. Default: the current proto, 1404x1872, firmware 3.29.1.0, server "fake". */
  hello?: Partial<Omit<Hello, "type">>
  /** Send HELLO as soon as the session starts (default); false waits for FakeSession.hello(). */
  greet?: boolean
  /** ACK every IMAGE as it arrives (default); false leaves it to FakeSession.ack(). */
  ackImages?: boolean
  /** Exit on BYE, as the server does (default); false keeps the session running. */
  exitOnBye?: boolean
  /** Whether `host` answers. An unreachable one fails as ssh does: a log line, exit 255. Default: all do. */
  reachable?: (host: string) => boolean
  /** Whether the server is installed. Without it run.sh is missing: a log line, exit 127. Default true. */
  installed?: boolean
  /**
   * The clock of the samples' `t` (ms; a session counts from its start).
   * Default Date.now: wall time under bun test, and app time under the
   * SolidRT test harness, which moves the date with its frames but keeps
   * performance.now() at 0. A sample given its own `t` keeps it.
   */
  clock?: () => number
}

/** A pen sample to send: unset fields default to a pen hovering at 0,0, pressure 1 if touching. */
export type PenInput = Partial<Omit<PenSample, "cancelled">>
/** A touch sample to send: unset fields default to contact 0, down at 0,0. */
export type TouchInput = Partial<Omit<TouchSample, "cancelled">>

export type FakeSession = {
  /** What the link asked to start. */
  target: SpawnTarget
  proc: ServerProcess
  /** Every frame the PC has sent, in order. */
  received: HostFrame[]
  /** The session has exited (or was never up: unreachable, not installed). */
  readonly ended: boolean
  /** Why the fake ended the session itself: the PC sent bytes it could not decode. */
  readonly error: Error | undefined
  /** Sends HELLO, with `fields` over the fake's own. */
  hello(fields?: Partial<Omit<Hello, "type">>): void
  pen(samples: PenInput[]): void
  touch(samples: TouchInput[]): void
  ack(seq: number): void
  /** Writes raw bytes to the session's stdout. */
  send(bytes: Uint8Array): void
  /** Writes to the session's stderr, where ssh, run.sh and the server log. */
  log(text: string): void
  /** Ends the session; the default 255 is ssh giving up on the connection. */
  exit(code?: number | null): void
  /** Resolves once `predicate(received)` holds; rejects if the PC sends what the fake cannot decode. */
  until(predicate: (received: HostFrame[]) => boolean): Promise<void>
  /** Resolves once the PC has sent `n` frames in this session. */
  waitForFrames(n: number): Promise<HostFrame[]>
}

export type FakeServer = ReturnType<typeof fakeServer>

const DEFAULT_HELLO: Omit<Hello, "type"> = { proto: PROTOCOL_VERSION, width: 1404, height: 1872, firmware: "3.29.1.0", server: "fake" }

export function fakeServer(options: FakeServerOptions = {}) {
  let sessions: FakeSession[] = []
  let spawned = new Set<() => void>()

  function start(target: SpawnTarget): FakeSession {
    let out!: ReadableStreamDefaultController<Uint8Array>
    let errOut!: ReadableStreamDefaultController<Uint8Array>
    let exited = Promise.withResolvers<{ code: number | null; signal?: string | null }>()
    let decoder = new HostFrameDecoder()
    let waiters = new Set<{ check: () => void; fail: (e: Error) => void }>()
    let error: Error | undefined
    let now = options.clock ?? Date.now
    let startedAt = now()
    let ended = false
    let end = (code: number | null, signal: string | null = null) => {
      if (ended) return
      ended = true
      out.close()
      errOut.close()
      exited.resolve({ code, signal })
    }
    let clock = () => Math.round(now() - startedAt)

    let session: FakeSession = {
      target,
      received: [],
      get ended() {
        return ended
      },
      get error() {
        return error
      },
      proc: {
        stdout: new ReadableStream({ start: c => void (out = c) }),
        stderr: new ReadableStream({ start: c => void (errOut = c) }),
        stdin: new WritableStream({
          write(chunk) {
            if (ended) throw new Error("fake server: broken pipe")
            let frames: HostFrame[]
            try {
              frames = decoder.push(chunk)
            } catch (e) {
              // A protocol error: fail the test that waits on this session, not hang it.
              error = e instanceof Error ? e : new Error(String(e))
              for (let w of waiters) w.fail(error)
              waiters.clear()
              end(255)
              throw error
            }
            for (let f of frames) {
              session.received.push(f)
              if (f.type === "image" && options.ackImages !== false) session.ack(f.seq)
              if (f.type === "bye" && options.exitOnBye !== false) end(0)
            }
            for (let w of waiters) w.check()
          },
        }),
        kill: () => end(null, "SIGTERM"),
        status: () => exited.promise,
      },
      hello: fields => session.send(encodeHello({ ...DEFAULT_HELLO, ...options.hello, ...fields })),
      pen: samples =>
        session.send(
          encodePen(
            samples.map(s => {
              let touching = s.touching ?? false
              return { t: clock(), x: 0, y: 0, pressure: touching ? 1 : 0, tiltX: 0, tiltY: 0, distance: 0, eraser: false, inRange: true, sideButton: false, ...s, touching }
            }),
          ),
        ),
      touch: samples =>
        session.send(
          encodeTouch(
            samples.map(s => {
              let touching = s.touching ?? true
              return { t: clock(), id: 0, x: 0, y: 0, pressure: touching ? 1 : 0, size: touching ? 20 : 0, ...s, touching }
            }),
          ),
        ),
      ack: seq => session.send(encodeAck(seq)),
      send(bytes) {
        if (!ended) out.enqueue(bytes)
      },
      log(text) {
        if (!ended) errOut.enqueue(new TextEncoder().encode(text))
      },
      exit: (code = 255) => end(code),
      until(predicate) {
        if (error) return Promise.reject(error)
        if (predicate(session.received)) return Promise.resolve()
        return new Promise((resolve, reject) => {
          let w = {
            check() {
              if (!predicate(session.received)) return
              waiters.delete(w)
              resolve()
            },
            fail: reject,
          }
          waiters.add(w)
        })
      },
      async waitForFrames(n) {
        await session.until(r => r.length >= n)
        return session.received
      },
    }

    if (options.reachable && !options.reachable(target.host)) {
      session.log(`ssh: connect to host ${target.host} port 22: No route to host\n`)
      end(255)
    } else if (options.installed === false) {
      session.log(`sh: ${target.command}: not found\n`)
      end(127)
    } else if (options.greet !== false) {
      session.hello()
    }
    return session
  }

  /** The newest session still running; throws if there is none. */
  function live(): FakeSession {
    let s = sessions.at(-1)
    if (!s || s.ended) throw new Error("fake server: no session running")
    return s
  }

  return {
    /** Pass this as LinkOptions.spawn. */
    spawn: ((target: SpawnTarget) => {
      let s = start(target)
      sessions.push(s)
      for (let l of spawned) l()
      return s.proc
    }) satisfies Spawn,
    /** Every session the link has started, in order: one per connection attempt. */
    sessions,
    /** The newest session, if it is still running. */
    get session(): FakeSession | undefined {
      let s = sessions.at(-1)
      return s && !s.ended ? s : undefined
    },
    /** Resolves with the `n`th session (1 = the first) once the link has started it. */
    waitForSession(n = 1): Promise<FakeSession> {
      if (sessions.length >= n) return Promise.resolve(sessions[n - 1])
      return new Promise(resolve => {
        let check = () => {
          if (sessions.length < n) return
          spawned.delete(check)
          resolve(sessions[n - 1])
        }
        spawned.add(check)
      })
    },
    /** Sends pen samples on the newest running session. */
    pen: (samples: PenInput[]) => live().pen(samples),
    /** Sends touch samples on the newest running session. */
    touch: (samples: TouchInput[]) => live().touch(samples),
    /** Drops the newest running session, as a lost connection does. */
    drop: () => live().exit(255),
  }
}
