/**
 * Replaces the tablet in tests.
 * @module
 */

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
  encodePower,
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
  encodePower,
  encodeTouch,
  type HostFrame,
} from "./protocol.ts"

/** The options of {@link fakeServer}. */
export type FakeServerOptions = {
  /**
   * The fields of HELLO. The defaults are the current `proto`, 1404 x 1872,
   * firmware 3.29.1.0 and server "fake".
   */
  hello?: Partial<Omit<Hello, "type">>
  /**
   * Sends HELLO at the start of a session. The default is `true`. If `false`,
   * call `hello()` of the session.
   */
  greet?: boolean
  /**
   * Acknowledges each IMAGE immediately. The default is `true`. If `false`,
   * call `ack()` of the session.
   */
  ackImages?: boolean
  /**
   * Ends the session at BYE, as the server does. The default is `true`. If
   * `false`, the session continues.
   */
  exitOnBye?: boolean
  /**
   * Tells if `host` answers. By default, all hosts answer. For a host that
   * does not answer, the session writes a log line and exits with code 255, as
   * `ssh` does.
   */
  reachable?: (host: string) => boolean
  /**
   * Tells if the server is installed. The default is `true`. If `false`, the
   * session writes a log line and exits with code 127.
   */
  installed?: boolean
  /**
   * The clock for the time `t` of the samples, in ms. Each session counts from
   * its start. The default is `Date.now`. In `bun test`, that is the real
   * time. In the SolidRT test harness, it is the time of the app. If you give
   * a sample its own `t`, the sample keeps it.
   */
  clock?: () => number
}

/**
 * A pen sample to send. You can omit fields. By default, the pen hovers at 0,
 * 0. If `touching` is `true`, the default pressure is 1.
 */
export type PenInput = Partial<Omit<PenSample, "cancelled">>
/** A touch sample to send. You can omit fields. By default, it is contact 0, down at 0, 0. */
export type TouchInput = Partial<Omit<TouchSample, "cancelled">>

/** One session of a fake tablet. */
export type FakeSession = {
  /** What the link asked `spawn` to start. */
  target: SpawnTarget
  /** The process that `spawn` returned to the link. */
  proc: ServerProcess
  /** All frames from your app, in order. */
  received: HostFrame[]
  /**
   * Tells if the session ended. It is also `true` if the session did not
   * start, because the host did not answer or the server is not installed.
   */
  readonly ended: boolean
  /** The error that ended the session, if your app sent data that is not correct. */
  readonly error: Error | undefined
  /** Sends HELLO. `fields` replace the default fields. */
  hello(fields?: Partial<Omit<Hello, "type">>): void
  /** Sends pen samples to your app. */
  pen(samples: PenInput[]): void
  /** Sends touch samples to your app. */
  touch(samples: TouchInput[]): void
  /** Acknowledges an image: the tablet has drawn it. */
  ack(seq: number): void
  /**
   * Presses the power button of the tablet: sends POWER and ends the session, as
   * the server does.
   */
  powerButton(): void
  /** Writes bytes to the stdout of the session. */
  send(bytes: Uint8Array): void
  /**
   * Writes text to the stderr of the session. `ssh`, the launcher and the
   * server write their logs there.
   */
  log(text: string): void
  /** Ends the session. The default code is 255, a lost connection. */
  exit(code?: number | null): void
  /**
   * Resolves when `predicate(received)` is true. Rejects if your app sends
   * data that is not correct.
   */
  until(predicate: (received: HostFrame[]) => boolean): Promise<void>
  /** Resolves when your app has sent `n` frames in this session. */
  waitForFrames(n: number): Promise<HostFrame[]>
}

/** A fake tablet. {@link fakeServer} makes it and shows its members. */
export type FakeServer = ReturnType<typeof fakeServer>

const DEFAULT_HELLO: Omit<Hello, "type"> = { proto: PROTOCOL_VERSION, width: 1404, height: 1872, firmware: "3.29.1.0", server: "fake" }

/** Makes a fake tablet. Give its `spawn` to `createLink`. */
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
      powerButton() {
        session.send(encodePower())
        end(0)
      },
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
    /** Starts a fake session. Give this function to `createLink`. */
    spawn: ((target: SpawnTarget) => {
      let s = start(target)
      sessions.push(s)
      for (let l of spawned) l()
      return s.proc
    }) satisfies Spawn,
    /** All sessions, in order. There is one for each connection attempt. */
    sessions,
    /** The newest session, or `undefined` if it does not run. */
    get session(): FakeSession | undefined {
      let s = sessions.at(-1)
      return s && !s.ended ? s : undefined
    },
    /** Resolves to session number `n` when the link has started it. The first session is 1. */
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
    /** Sends pen samples in the newest session. */
    pen: (samples: PenInput[]) => live().pen(samples),
    /** Sends touch samples in the newest session. */
    touch: (samples: TouchInput[]) => live().touch(samples),
    /** Ends the newest session, as a lost connection does. */
    drop: () => live().exit(255),
  }
}
