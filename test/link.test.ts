import { test, expect, jest, spyOn } from "bun:test"
import { createLink, REMOTE_RUN, type LinkOptions, type LinkStatus } from "../src/link.ts"
import { encodePower, ENCODING, WAVEFORM } from "../src/protocol.ts"
import { fakeServer } from "../src/testing.ts"

const tick = () => new Promise(r => setTimeout(r, 0))

test("connects, reports HELLO, delivers pen samples and resolves sendPage true on ACK", async () => {
  let tablet = fakeServer({ ackImages: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let states: LinkStatus["state"][] = []
  link.onStatus(s => states.push(s.state))
  let hellos = 0
  link.onHello(() => hellos++)
  let samples: { x: number; touching: boolean }[] = []
  link.onPen(s => samples.push(...s))

  link.connect()
  let session = await tablet.waitForSession()
  expect(session.target.host).toBe("tablet")
  expect(session.target.command).toBe(REMOTE_RUN)
  expect(session.target.sshArgs.slice(-2)).toEqual(["tablet", REMOTE_RUN])
  session.pen([{ x: 100, y: 200, touching: true }])
  await tick()
  expect(link.isConnected()).toBe(true)
  expect(hellos).toBe(1)
  expect(samples).toEqual([expect.objectContaining({ x: 100, y: 200, touching: true })])

  let sent = link.sendPage(new Uint8Array([1, 2, 3]), 1404, 1872)
  let [image] = await session.waitForFrames(1)
  if (image.type !== "image") throw new Error(`expected an IMAGE, got ${image.type}`)
  expect(image.rect).toEqual({ x: 0, y: 0, w: 1404, h: 1872 })
  expect(image.encoding).toBe(ENCODING.ZLIB)
  let settled = false
  sent.then(() => (settled = true))
  await tick()
  expect(settled).toBe(false)
  session.ack(image.seq)
  expect(await sent).toBe(true)

  link.disconnect()
  await session.waitForFrames(2)
  expect(session.received[1].type).toBe("bye")
  expect(session.ended).toBe(true) // the server quits on BYE
  await tick()
  expect(states).toEqual(["connecting", "connected", "idle"])
})

test("a host that cannot be started falls through to the next one", async () => {
  let tablet = fakeServer()
  let link = createLink({
    hosts: () => ["usb", "wifi"],
    spawn: target => {
      if (target.host === "usb") throw new Error("ssh not found on PATH")
      return tablet.spawn(target)
    },
    log: () => {},
  })
  let hosts: string[] = []
  link.onStatus(s => s.state === "connecting" && hosts.push(s.host))
  link.connect()
  await tick()
  await tick()
  expect(hosts).toEqual(["usb", "wifi"])
  expect(link.status()).toEqual(expect.objectContaining({ state: "connected", host: "wifi" }))
  link.dispose()
  await tick()
})

test("a file that ssh itself does not find is not a missing server", async () => {
  let tablet = fakeServer({ greet: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  link.connect()
  let session = await tablet.waitForSession()
  session.log("key: No such file or directory\n")
  await tick()
  session.exit(255)
  await tick()
  expect(link.status()).toEqual({ state: "error", message: "tablet: key: No such file or directory" })
  link.dispose()
})

test("an unreachable host falls through too, as ssh fails on it", async () => {
  let tablet = fakeServer({ reachable: host => host === "wifi" })
  let link = createLink({ hosts: () => ["usb", "wifi"], spawn: tablet.spawn, log: () => {} })
  link.connect()
  await tablet.waitForSession(2)
  await tick()
  expect(tablet.sessions.map(s => [s.target.host, s.ended])).toEqual([["usb", true], ["wifi", false]])
  expect(link.status()).toEqual(expect.objectContaining({ state: "connected", host: "wifi" }))
  link.dispose()
})

test("a tablet without the server is reported as such, with the app's hint", async () => {
  let errors: string[] = []
  for (let installHint of [undefined, "run `myapp setup`"]) {
    let tablet = fakeServer({ installed: false })
    let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {}, installHint })
    link.onStatus(s => s.state === "error" && errors.push(s.message))
    link.connect()
    await tick()
    await tick()
    link.dispose()
  }
  expect(errors).toEqual(["tablet: remlink server not installed on the tablet", "tablet: remlink server not installed on the tablet: run `myapp setup`"])
})

test("sendImage sends one rectangle and resolves true on its ACK", async () => {
  let tablet = fakeServer({ ackImages: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  link.connect()
  let session = await tablet.waitForSession()
  await tick()

  let data = new Uint8Array(30 * 20).fill(128)
  let sent = link.sendImage({ x: 100, y: 200, w: 30, h: 20 }, data, ENCODING.RAW)
  let [image] = await session.waitForFrames(1)
  expect(image).toEqual({ type: "image", seq: expect.any(Number), rect: { x: 100, y: 200, w: 30, h: 20 }, encoding: ENCODING.RAW, waveform: WAVEFORM.AUTO, data })
  if (image.type !== "image") return

  let settled = false
  sent.then(() => (settled = true))
  session.ack(image.seq + 1) // another image's ACK
  await tick()
  expect(settled).toBe(false)
  session.ack(image.seq)
  expect(await sent).toBe(true)
  link.dispose()
})

test("delivers touch samples to onTouch listeners until they unsubscribe", async () => {
  let tablet = fakeServer()
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let seen: { id: number; x: number; y: number; touching: boolean }[] = []
  let off = link.onTouch(samples => seen.push(...samples))
  link.connect()
  await tablet.waitForSession()
  tablet.touch([{ id: 1, x: 300, y: 400 }])
  tablet.touch([{ id: 1, x: 300, y: 400, touching: false }])
  await tick()
  expect(seen).toEqual([
    expect.objectContaining({ id: 1, x: 300, y: 400, pressure: 1, touching: true }),
    expect.objectContaining({ id: 1, x: 300, y: 400, pressure: 0, touching: false }),
  ])
  off()
  tablet.touch([{ id: 2, x: 10, y: 10 }])
  await tick()
  expect(seen.length).toBe(2)
  link.dispose()
})

test("a dropped link stops reading connected, and an image it leaves unACKed resolves false", async () => {
  let tablet = fakeServer({ ackImages: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  link.connect()
  let session = await tablet.waitForSession()
  await tick()
  let pending = link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)
  await session.waitForFrames(1)

  tablet.drop() // ssh gave up on the connection
  expect(await pending).toBe(false) // nothing will ACK it any more
  await tick()
  expect(link.isConnected()).toBe(false)
  expect(link.status()).toEqual({ state: "error", message: "tablet: connection lost" })
  expect(await link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)).toBe(false)
  expect(await link.clear()).toBe(false)
  link.dispose()
})

test("a session winding down after disconnect() leaves the next one alone", async () => {
  let tablet = fakeServer({ exitOnBye: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let states: LinkStatus["state"][] = []
  link.onStatus(s => states.push(s.state))
  let pens = 0
  link.onPen(() => pens++)

  link.connect()
  let first = await tablet.waitForSession(1)
  await tick()
  link.disconnect() // BYE sent; the first ssh is still running
  link.connect()
  let second = await tablet.waitForSession(2)
  await tick()
  expect(link.isConnected()).toBe(true)

  first.pen([{ x: 1, y: 1, touching: true }]) // the old session still talks: not to the listeners
  first.exit(0)
  await tick()
  await tick()
  expect(pens).toBe(0)
  expect(link.isConnected()).toBe(true)
  // It goes to the new session, which the old one's end did not close.
  expect(await link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)).toBe(true)
  expect(second.received.map(f => f.type)).toEqual(["image"])
  expect(states).toEqual(["connecting", "connected", "idle", "connecting", "connected"])
  link.dispose()
})

test("a session that says HELLO after disconnect() does not turn the status back to connected", async () => {
  let tablet = fakeServer({ greet: false, exitOnBye: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  link.connect()
  let session = await tablet.waitForSession()
  await tick()
  link.disconnect()
  session.hello()
  await tick()
  expect(link.status()).toEqual({ state: "idle" })
  link.dispose()
})

test("server log lines are passed on whole, however stderr is chunked", async () => {
  let tablet = fakeServer({ greet: false })
  let lines: string[] = []
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: line => lines.push(line) })
  link.connect()
  let session = await tablet.waitForSession()
  session.log("Warning: Permanently added the host key\nremlink-server: cap")
  session.log("tured xochitl's screen\nTouchReader: /dev/input/event2 max 1403 1871")
  await tick()
  session.exit(0)
  await tick()
  await tick()
  expect(lines).toEqual(["remlink-server: captured xochitl's screen", "TouchReader: /dev/input/event2 max 1403 1871"])
  link.dispose()
})

test("the ink area is kept by the link and told to every server it connects to", async () => {
  let tablet = fakeServer()
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let box = [{ x: 0, y: 1500, w: 1404, h: 300 }]
  link.setInk(box) // before there is a link at all
  link.connect()
  let first = await tablet.waitForSession(1)
  await first.waitForFrames(1)
  expect(first.received[0]).toEqual({ type: "setInk", on: true, area: box })

  link.setInk(false)
  await first.waitForFrames(2)
  expect(first.received[1]).toEqual({ type: "setInk", on: false, area: [] })
  link.setInk([]) // no rectangle to draw in: off
  await first.waitForFrames(3)
  expect(first.received[2]).toEqual({ type: "setInk", on: false, area: [] })
  box[0].y = 7 // the caller's array is its own again
  link.setInk([{ x: 1, y: 2, w: 3, h: 4 }])
  await first.waitForFrames(4)

  tablet.drop() // the link drops; a new server starts with ink everywhere
  let second = await tablet.waitForSession(2)
  await second.waitForFrames(1)
  expect(second.received[0]).toEqual({ type: "setInk", on: true, area: [{ x: 1, y: 2, w: 3, h: 4 }] })
  link.dispose()
}, 10000)

test("a server is told nothing while ink is everywhere, its own default", async () => {
  let tablet = fakeServer()
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  link.connect()
  let session = await tablet.waitForSession()
  await tick()
  expect(await link.sendPage(new Uint8Array([1]), 1404, 1872, WAVEFORM.MONO)).toBe(true)
  expect(session.received).toEqual([expect.objectContaining({ type: "image", waveform: WAVEFORM.MONO })])
  link.dispose()
})

test("a dropped link ends the contacts and the stroke it leaves open", async () => {
  let tablet = fakeServer()
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let touches: object[] = []
  link.onTouch(samples => touches.push(...samples))
  let pens: object[] = []
  link.onPen(samples => pens.push(...samples))
  link.connect()
  await tablet.waitForSession()
  tablet.touch([{ t: 0, id: 1, x: 300, y: 400 }])
  tablet.touch([{ t: 0, id: 2, x: 50, y: 60 }])
  tablet.touch([{ t: 0, id: 2, x: 50, y: 60, touching: false }]) // this one lifted by itself
  tablet.pen([{ x: 100, y: 200, touching: true }])
  await tick()
  touches.length = 0
  pens.length = 0

  tablet.drop()
  await tick()
  await tick()
  expect(touches).toEqual([{ t: 0, id: 1, x: 300, y: 400, pressure: 0, size: 0, touching: false, cancelled: true }])
  expect(pens).toEqual([expect.objectContaining({ x: 100, y: 200, pressure: 0, touching: false, inRange: false, cancelled: true })])
  expect(link.status().state).toBe("error") // and the listeners heard it first
  link.dispose()
})

test("disconnect() ends them too, once", async () => {
  let tablet = fakeServer({ exitOnBye: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  let touches: { id: number; touching: boolean; cancelled?: true }[] = []
  link.onTouch(samples => touches.push(...samples))
  let pens: { touching: boolean; inRange: boolean }[] = []
  link.onPen(samples => pens.push(...samples))
  link.connect()
  let session = await tablet.waitForSession()
  session.touch([{ id: 4, x: 10, y: 20 }])
  session.pen([{ x: 1, y: 1 }]) // hovering
  await tick()
  link.disconnect()
  session.touch([{ id: 4, x: 10, y: 20, touching: false }]) // the server's own last words go unheard
  session.exit(0)
  await tick()
  await tick()
  expect(touches.map(s => [s.id, s.touching, s.cancelled])).toEqual([[4, true, undefined], [4, false, true]])
  expect(pens.map(s => [s.touching, s.inRange])).toEqual([[false, true], [false, false]])
})

test("the power button ends the session with a reason, and the link does not connect again by itself", async () => {
  jest.useFakeTimers()
  try {
    let tablet = fakeServer({ ackImages: false })
    let link = createLink({ hosts: () => ["usb", "wifi"], spawn: tablet.spawn, log: () => {} })
    let states: LinkStatus[] = []
    link.onStatus(s => states.push(s))
    let pens: { touching: boolean; cancelled?: true }[] = []
    link.onPen(samples => pens.push(...samples))
    let settle = async () => {
      for (let i = 0; i < 20; i++) await Promise.resolve()
    }
    link.connect()
    let session = await tablet.waitForSession()
    session.pen([{ x: 1, y: 1, touching: true }])
    await settle()
    let sent = link.sendPage(new Uint8Array([1]), 1404, 1872)
    session.powerButton()
    expect(await sent).toBe(false)
    await settle()
    expect(states.map(s => s.state)).toEqual(["connecting", "connected", "idle"])
    expect(link.status()).toEqual({ state: "idle", reason: "power-button" })
    expect(pens.map(s => [s.touching, s.cancelled])).toEqual([[true, undefined], [false, true]])
    jest.advanceTimersByTime(60_000)
    await settle()
    expect(tablet.sessions.length).toBe(1)
    expect(link.status()).toEqual({ state: "idle", reason: "power-button" })

    link.connect() // the user asks for it
    await settle()
    expect(tablet.sessions.length).toBe(2)
    expect(link.isConnected()).toBe(true)
    link.disconnect()
    expect(link.status()).toEqual({ state: "idle" })
  } finally {
    jest.useRealTimers()
  }
})

test("an ssh that does not end after the power button is killed", async () => {
  jest.useFakeTimers()
  try {
    let tablet = fakeServer()
    let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
    link.connect()
    let session = await tablet.waitForSession()
    session.send(encodePower()) // and the session stays
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect([link.status(), session.ended]).toEqual([{ state: "idle", reason: "power-button" }, false])
    jest.advanceTimersByTime(2000)
    expect(session.ended).toBe(true)
  } finally {
    jest.useRealTimers()
  }
})

test("a listener that throws is reported, and stops neither the other listeners nor the link", async () => {
  let errors = spyOn(console, "error").mockImplementation(() => {})
  try {
    let tablet = fakeServer()
    let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
    let bug = new Error("a bug in the app")
    let fail = () => {
      throw bug
    }
    link.onStatus(fail)
    link.onHello(fail)
    link.onPen(fail)
    link.onTouch(fail)
    let pens = 0, touches = 0
    link.onPen(() => pens++)
    link.onTouch(() => touches++)
    link.connect()
    await tablet.waitForSession()
    tablet.pen([{ touching: true }])
    await tick()
    tablet.pen([{}])
    tablet.touch([{ id: 0 }])
    await tick()
    expect([pens, touches]).toEqual([2, 1])
    expect(link.isConnected()).toBe(true)
    expect(await link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)).toBe(true)
    let reported = errors.mock.calls.map(([message]) => String(message).match(/on[A-Z][a-z]+/)?.[0])
    expect(reported).toEqual(["onStatus", "onStatus", "onHello", "onPen", "onPen", "onTouch"])
    expect(errors.mock.calls[0][1]).toBe(bug)
    link.dispose()
    await tick()
  } finally {
    errors.mockRestore()
  }
})

test("bytes that are no frames end the session, before HELLO and after it", async () => {
  for (let greet of [false, true]) {
    let tablet = fakeServer({ greet })
    let lines: string[] = []
    let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: line => lines.push(line) })
    link.connect()
    let session = await tablet.waitForSession()
    await tick()
    session.send(new TextEncoder().encode("Welcome!\n")) // a login script that prints
    await tick()
    await tick()
    expect(session.ended).toBe(true) // killed, not left to hang
    expect(lines).toEqual([expect.stringContaining("bad frame length")])
    // The link tries again from here, as after any error.
    expect(link.status()).toEqual({ state: "error", message: greet ? "tablet: connection lost" : `tablet: ${lines[0]}` })
    link.dispose()
  }
})

/** A link to a tablet without the server, and all that its status was. */
function withoutServer(install: LinkOptions["install"], hosts = ["tablet"]) {
  let options = { installed: false }
  let tablet = fakeServer(options)
  let link = createLink({ hosts: () => hosts, spawn: tablet.spawn, log: () => {}, install })
  let seen: LinkStatus[] = []
  link.onStatus(s => seen.push(s))
  let until = async (done: () => boolean) => {
    for (let i = 0; !done(); i++) {
      if (i > 5000) throw new Error(`the status is still ${JSON.stringify(link.status())}`)
      await Bun.sleep(1)
    }
  }
  return { options, tablet, link, seen, until }
}

test("the link installs a missing server, and then connects", async () => {
  let hosts: string[] = []
  let { options, tablet, link, seen, until } = withoutServer(async host => {
    hosts.push(host)
    options.installed = true
  })
  link.connect()
  await until(() => link.isConnected())
  expect(hosts).toEqual(["tablet"])
  expect(seen.map(s => s.state)).toEqual(["connecting", "installing", "connecting", "connected"])
  expect(tablet.sessions.length).toBe(2)
  link.dispose()
})

test("an installation that fails is tried one time for each connect()", async () => {
  let installs = 0
  let { tablet, link, until } = withoutServer(async () => {
    installs++
    throw new Error("no space")
  })
  let failed = { state: "error", message: "tablet: no space", code: "not-installed" }
  link.connect()
  await until(() => link.status().state === "error")
  expect(link.status()).toEqual(failed as LinkStatus)
  // The link tries again after 3 s, and still tells why.
  await tablet.waitForSession(2)
  await until(() => link.status().state === "error")
  expect(link.status()).toEqual(failed as LinkStatus)
  expect(installs).toBe(1)
  link.disconnect()
  link.connect()
  await until(() => installs === 2)
  link.dispose()
}, 10_000)

test("each host gets its own installation", async () => {
  let hosts: string[] = []
  let { options, link, until } = withoutServer(async host => {
    hosts.push(host)
    if (host === "wifi") throw new Error("the connection dropped")
    options.installed = true
  }, ["wifi", "usb"])
  link.connect()
  await until(() => link.isConnected())
  expect(hosts).toEqual(["wifi", "usb"])
  link.dispose()
})

for (let stop of ["disconnect", "dispose"] as const) {
  test(`${stop}() stops an installation, and nothing connects after it`, async () => {
    let signal: AbortSignal | undefined
    let finish = Promise.withResolvers<void>()
    let { options, tablet, link, until } = withoutServer((_, s) => ((signal = s), finish.promise))
    link.connect()
    await until(() => signal !== undefined)
    link[stop]()
    expect(signal!.aborted).toBe(true)
    expect(link.status()).toEqual({ state: "idle" })
    // Also when the installation does not look at its signal.
    options.installed = true
    finish.resolve()
    await Bun.sleep(5)
    expect(tablet.sessions.length).toBe(1)
    expect(link.status()).toEqual({ state: "idle" })
  })
}

test("a server that is there but does not run is not installed again", async () => {
  let installs = 0
  let tablet = fakeServer({ greet: false })
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {}, install: async () => void installs++ })
  link.connect()
  let session = await tablet.waitForSession()
  session.log("remlink-server: error while loading shared libraries: libQt6Quick.so.6: No such file or directory\n")
  session.exit(126) // what run.sh makes of it
  while (link.status().state !== "error") await Bun.sleep(1)
  expect(link.status()).toEqual({
    state: "error",
    message: "tablet: remlink-server: error while loading shared libraries: libQt6Quick.so.6: No such file or directory",
  })
  expect(installs).toBe(0)
  link.dispose()
})

test("connect() after dispose() does nothing", async () => {
  let tablet = fakeServer()
  let link = createLink({ hosts: () => ["tablet"], spawn: tablet.spawn, log: () => {} })
  link.dispose()
  link.connect()
  await tick()
  expect(tablet.sessions.length).toBe(0)
})
