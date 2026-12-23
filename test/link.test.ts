import { test, expect } from "bun:test"
import { createLink, type AgentProcess, type LinkStatus } from "../src/link.ts"
import { ENCODING, FRAME, WAVEFORM, encodeSetInk } from "../src/protocol.ts"

function frame(type: number, payload: Uint8Array): Uint8Array {
  let out = new Uint8Array(5 + payload.length)
  new DataView(out.buffer).setUint32(0, payload.length + 1, true)
  out[4] = type
  out.set(payload, 5)
  return out
}

function hello(width = 1404, height = 1872): Uint8Array {
  let fw = new TextEncoder().encode("3.29")
  let agent = new TextEncoder().encode("test")
  let p = new Uint8Array(9 + 1 + fw.length + 1 + agent.length)
  let v = new DataView(p.buffer)
  p.set(new TextEncoder().encode("RMKD"), 0)
  p[4] = 1
  v.setUint16(5, width, true)
  v.setUint16(7, height, true)
  p[9] = fw.length
  p.set(fw, 10)
  p[10 + fw.length] = agent.length
  p.set(agent, 11 + fw.length)
  return frame(FRAME.HELLO, p)
}

/** A pen sample: touching, or else hovering in range. */
function pen(x: number, y: number, touching: boolean): Uint8Array {
  let p = new Uint8Array(2 + 16)
  let v = new DataView(p.buffer)
  v.setUint16(0, 1, true)
  v.setUint16(6, x * 16, true)
  v.setUint16(8, y * 16, true)
  v.setUint16(10, touching ? 4095 : 0, true)
  p[17] = touching ? 1 | 4 : 4
  return frame(FRAME.PEN, p)
}

function touch(id: number, x: number, y: number, touching: boolean): Uint8Array {
  let p = new Uint8Array(2 + 12)
  let v = new DataView(p.buffer)
  v.setUint16(0, 1, true)
  v.setUint16(6, x * 16, true)
  v.setUint16(8, y * 16, true)
  p[10] = touching ? 255 : 0
  p[12] = id
  p[13] = touching ? 1 : 0
  return frame(FRAME.TOUCH, p)
}

function ack(seq: number): Uint8Array {
  let p = new Uint8Array(4)
  new DataView(p.buffer).setUint32(0, seq, true)
  return frame(FRAME.ACK, p)
}

/** A stand-in for `ssh host run.sh`: the test plays the agent. */
function fakeAgent() {
  let out!: ReadableStreamDefaultController<Uint8Array>
  let errOut!: ReadableStreamDefaultController<Uint8Array>
  let exited = Promise.withResolvers<{ code: number | null }>()
  let written: Uint8Array[] = []
  let wrote: (() => void) | null = null
  let ended = false
  let end = (code: number | null) => {
    if (ended) return
    ended = true
    out.close()
    errOut.close()
    exited.resolve({ code })
  }
  let proc: AgentProcess = {
    stdout: new ReadableStream({ start: c => void (out = c) }),
    stderr: new ReadableStream({ start: c => void (errOut = c) }),
    stdin: new WritableStream({
      write(chunk) {
        written.push(chunk)
        wrote?.()
      },
    }),
    kill: () => end(null),
    status: () => exited.promise,
  }
  return {
    proc,
    written,
    send: (bytes: Uint8Array) => out.enqueue(bytes),
    /** Writes to the session's stderr, where ssh, run.sh and the agent log. */
    log: (text: string) => errOut.enqueue(new TextEncoder().encode(text)),
    exit: end,
    /** Resolves once the link has written `n` frames in total. */
    async waitForWrites(n: number) {
      while (written.length < n) await new Promise<void>(r => (wrote = r))
    },
  }
}

const tick = () => new Promise(r => setTimeout(r, 0))

test("connects, reports HELLO, delivers pen samples and resolves sendPage on ACK", async () => {
  let agent = fakeAgent()
  let spawned: string[][] = []
  let link = createLink({
    hosts: () => ["tablet"],
    spawn: args => (spawned.push(args), agent.proc),
    log: () => {},
  })
  let states: LinkStatus["state"][] = []
  link.onStatus(s => states.push(s.state))
  let hellos = 0
  link.onHello(() => hellos++)
  let samples: { x: number; touching: boolean }[] = []
  link.onPen(s => samples.push(...s))

  link.connect()
  expect(spawned[0]).toContain("tablet")
  expect(spawned[0].at(-1)).toBe("/home/root/remlink/run.sh")
  agent.send(hello())
  agent.send(pen(100, 200, true))
  await tick()
  expect(link.isConnected()).toBe(true)
  expect(hellos).toBe(1)
  expect(samples).toEqual([expect.objectContaining({ x: 100, y: 200, touching: true })])

  let sent = link.sendPage(new Uint8Array([1, 2, 3]), 1404, 1872)
  await agent.waitForWrites(1)
  let image = agent.written[0]
  expect(image[4]).toBe(FRAME.IMAGE)
  let seq = new DataView(image.buffer, image.byteOffset).getUint32(5, true)
  let settled = false
  sent.then(() => (settled = true))
  await tick()
  expect(settled).toBe(false)
  agent.send(ack(seq))
  await sent

  link.disconnect()
  await agent.waitForWrites(2)
  expect(agent.written[1][4]).toBe(FRAME.BYE)
  agent.exit(0)
  await tick()
  expect(states).toEqual(["connecting", "connected", "idle"])
})

test("a host that cannot be started falls through to the next one", async () => {
  let agent = fakeAgent()
  let link = createLink({
    hosts: () => ["usb", "wifi"],
    spawn: args => {
      if (args.includes("usb")) throw new Error("ssh not found on PATH")
      return agent.proc
    },
    log: () => {},
  })
  let hosts: string[] = []
  link.onStatus(s => s.state === "connecting" && hosts.push(s.host))
  link.connect()
  await tick()
  agent.send(hello())
  await tick()
  expect(hosts).toEqual(["usb", "wifi"])
  expect(link.status()).toEqual(expect.objectContaining({ state: "connected", host: "wifi" }))
  link.dispose()
  await tick()
})

test("an agent that exits before HELLO is reported as an error", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  let errors: string[] = []
  link.onStatus(s => s.state === "error" && errors.push(s.message))
  link.connect()
  agent.exit(127)
  await tick()
  await tick()
  expect(errors).toEqual(["tablet: agent not installed on the tablet: run `bun run device:deploy`"])
  link.dispose()
})

test("sendImage sends one rectangle and resolves on its ACK", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  link.connect()
  agent.send(hello())
  await tick()

  let data = new Uint8Array(30 * 20).fill(128)
  let sent = link.sendImage({ x: 100, y: 200, w: 30, h: 20 }, data, ENCODING.RAW)
  await agent.waitForWrites(1)
  let f = agent.written[0]
  let v = new DataView(f.buffer, f.byteOffset)
  expect(f[4]).toBe(FRAME.IMAGE)
  expect([v.getUint16(9, true), v.getUint16(11, true), v.getUint16(13, true), v.getUint16(15, true)]).toEqual([100, 200, 30, 20])
  expect(f[17]).toBe(ENCODING.RAW)
  expect(f.length).toBe(5 + 14 + data.length)

  let settled = false
  sent.then(() => (settled = true))
  agent.send(ack(v.getUint32(5, true) + 1)) // another image's ACK
  await tick()
  expect(settled).toBe(false)
  agent.send(ack(v.getUint32(5, true)))
  await sent
  link.dispose()
})

test("delivers touch samples to onTouch listeners until they unsubscribe", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  let seen: { id: number; x: number; y: number; touching: boolean }[] = []
  let off = link.onTouch(samples => seen.push(...samples))
  link.connect()
  agent.send(hello())
  agent.send(touch(1, 300, 400, true))
  agent.send(touch(1, 300, 400, false))
  await tick()
  expect(seen).toEqual([
    expect.objectContaining({ id: 1, x: 300, y: 400, pressure: 1, touching: true }),
    expect.objectContaining({ id: 1, x: 300, y: 400, pressure: 0, touching: false }),
  ])
  off()
  agent.send(touch(2, 10, 10, true))
  await tick()
  expect(seen.length).toBe(2)
  link.dispose()
})

test("a dropped link stops reading connected, and sending then fails", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  link.connect()
  agent.send(hello())
  await tick()
  let pending = link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)
  await agent.waitForWrites(1)

  agent.exit(255) // ssh gave up on the connection
  await pending // nothing will ACK it any more
  await tick()
  expect(link.isConnected()).toBe(false)
  expect(link.status()).toEqual({ state: "error", message: "tablet: connection lost" })
  await expect(link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)).rejects.toThrow("not connected")
  link.dispose()
})

test("a session winding down after disconnect() leaves the next one alone", async () => {
  let first = fakeAgent()
  let second = fakeAgent()
  let agents = [first, second]
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agents.shift()!.proc, log: () => {} })
  let states: LinkStatus["state"][] = []
  link.onStatus(s => states.push(s.state))
  let pens = 0
  link.onPen(() => pens++)

  link.connect()
  first.send(hello())
  await tick()
  link.disconnect() // BYE sent; the first ssh is still running
  link.connect()
  await tick()
  second.send(hello())
  await tick()
  expect(link.isConnected()).toBe(true)

  first.send(pen(1, 1, true)) // the old session still talks: not to the listeners
  first.exit(0)
  await tick()
  await tick()
  expect(pens).toBe(0)
  expect(link.isConnected()).toBe(true)
  let sent = link.sendImage({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([0]), ENCODING.RAW)
  await second.waitForWrites(1) // it went to the new session, which the old one's end did not close
  let image = second.written[0]
  second.send(ack(new DataView(image.buffer, image.byteOffset).getUint32(5, true)))
  await sent
  expect(states).toEqual(["connecting", "connected", "idle", "connecting", "connected"])
  link.dispose()
})

test("a session that says HELLO after disconnect() does not turn the status back to connected", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  link.connect()
  await tick()
  link.disconnect()
  agent.send(hello())
  await tick()
  expect(link.status()).toEqual({ state: "idle" })
  link.dispose()
})

test("agent log lines are passed on whole, however stderr is chunked", async () => {
  let agent = fakeAgent()
  let lines: string[] = []
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: line => lines.push(line) })
  link.connect()
  agent.log("Warning: Permanently added the host key\nremlink-agent: cap")
  agent.log("tured xochitl's screen\nTouchReader: /dev/input/event2 max 1403 1871")
  await tick()
  agent.exit(0)
  await tick()
  await tick()
  expect(lines).toEqual(["remlink-agent: captured xochitl's screen", "TouchReader: /dev/input/event2 max 1403 1871"])
  link.dispose()
})

test("the ink area is kept by the link and told to every agent it connects to", async () => {
  let first = fakeAgent()
  let second = fakeAgent()
  let agents = [first, second]
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agents.shift()!.proc, log: () => {} })
  let box = [{ x: 0, y: 1500, w: 1404, h: 300 }]
  link.setInk(box) // before there is a link at all
  link.connect()
  first.send(hello())
  await first.waitForWrites(1)
  expect(first.written[0]).toEqual(encodeSetInk(true, box))

  link.setInk(false)
  await first.waitForWrites(2)
  expect(first.written[1]).toEqual(encodeSetInk(false))
  link.setInk([]) // no rectangle to draw in: off
  await first.waitForWrites(3)
  expect(first.written[2]).toEqual(encodeSetInk(false))
  box[0].y = 7 // the caller's array is its own again
  link.setInk([{ x: 1, y: 2, w: 3, h: 4 }])
  await first.waitForWrites(4)

  first.exit(255) // the link drops; a new agent starts with ink everywhere
  let reconnected = new Promise<void>(r => link.onStatus(s => s.state === "connecting" && r()))
  await reconnected
  second.send(hello())
  await second.waitForWrites(1)
  expect(second.written[0]).toEqual(encodeSetInk(true, [{ x: 1, y: 2, w: 3, h: 4 }]))
  link.dispose()
}, 10000)

test("an agent is told nothing while ink is everywhere, its own default", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  link.connect()
  agent.send(hello())
  await tick()
  link.sendPage(new Uint8Array([1]), 1404, 1872, WAVEFORM.MONO)
  await agent.waitForWrites(1)
  expect(agent.written[0][4]).toBe(FRAME.IMAGE)
  expect(agent.written[0][18]).toBe(WAVEFORM.MONO)
  link.dispose()
})

test("a dropped link ends the contacts and the stroke it leaves open", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  let touches: object[] = []
  link.onTouch(samples => touches.push(...samples))
  let pens: object[] = []
  link.onPen(samples => pens.push(...samples))
  link.connect()
  agent.send(hello())
  agent.send(touch(1, 300, 400, true))
  agent.send(touch(2, 50, 60, true))
  agent.send(touch(2, 50, 60, false)) // this one lifted by itself
  agent.send(pen(100, 200, true))
  await tick()
  touches.length = 0
  pens.length = 0

  agent.exit(255)
  await tick()
  await tick()
  expect(touches).toEqual([{ t: 0, id: 1, x: 300, y: 400, pressure: 0, size: 0, touching: false, cancelled: true }])
  expect(pens).toEqual([expect.objectContaining({ x: 100, y: 200, pressure: 0, touching: false, inRange: false, cancelled: true })])
  expect(link.status().state).toBe("error") // and the listeners heard it first
  link.dispose()
})

test("disconnect() ends them too, once", async () => {
  let agent = fakeAgent()
  let link = createLink({ hosts: () => ["tablet"], spawn: () => agent.proc, log: () => {} })
  let touches: { id: number; touching: boolean; cancelled?: true }[] = []
  link.onTouch(samples => touches.push(...samples))
  let pens: { touching: boolean; inRange: boolean }[] = []
  link.onPen(samples => pens.push(...samples))
  link.connect()
  agent.send(hello())
  agent.send(touch(4, 10, 20, true))
  agent.send(pen(1, 1, false)) // hovering
  await tick()
  link.disconnect()
  agent.send(touch(4, 10, 20, false)) // the agent's own last words go unheard
  agent.exit(0)
  await tick()
  await tick()
  expect(touches.map(s => [s.id, s.touching, s.cancelled])).toEqual([[4, true, undefined], [4, false, true]])
  expect(pens.map(s => [s.touching, s.inRange])).toEqual([[false, true], [false, false]])
})
