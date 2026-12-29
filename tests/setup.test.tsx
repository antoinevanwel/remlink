import { expect, test } from "@solidrt/test"
import { file } from "flux:fs"
import { connect } from "flux:ssh"
import { createTabletLink, findWifi, pairTablet, SERVER_VERSION, serverState, SetupError, loginOptions, type TabletLink, type Wifi } from "../src/solidrt/index.ts"
import { updateWith } from "../src/solidrt/install.ts"
import { pairWith } from "../src/solidrt/pairing.ts"
import { fakeServer, type FakeServerOptions } from "../src/testing.ts"
import { rejection, sh, withSshd, type Sshd } from "./sshd.ts"

// The setup of a tablet: the pairing and WiFi against a real OpenSSH server
// (sshd.ts), and the update against a fake tablet. A server without root cannot
// check a password, so the first login is with a key here.

const pair = ({ host, port, pairing }: Sshd, options: Partial<Parameters<typeof pairWith>[1]> = {}) =>
  pairWith({ privateKey: pairing.privateKey }, { host, port, hostKey: pairing.hostKey, ...options })

test("after the pairing the app logs in with its own key, and a second pairing adds none", async () => {
  await withSshd(async sshd => {
    let first = await pair(sshd, { comment: "my app" })
    expect(first.hostKey).toEqual(sshd.pairing.hostKey)
    // Stored and read back, as an app does.
    let second = await pair(sshd, { pairing: JSON.parse(JSON.stringify(first)) })
    expect(second).toEqual(first)
    let lines = (await file(`${sshd.dir}/.ssh/authorized_keys`).text()).split("\n").filter(Boolean)
    expect(lines.length).toBe(2) // the first key, and the app's
    expect(lines[1].endsWith("my app")).toBe(true)

    let [username, address] = sshd.host.split("@")
    let session = await connect(address, { username, port: sshd.port, ...loginOptions(first) })
    expect((await session.command("echo $HOME").output()).stdout).toBe(sshd.dir + "\n")
    session.close()
  }, { asHome: true })
})

test("a tablet that does not take the key says why", async () => {
  await withSshd(async sshd => {
    await sh('printf "#!/bin/sh\\necho no space >&2\\nexit 1\\n" > "$1/bin/touch"; chmod +x "$1/bin/touch"', sshd.dir)
    let error = await rejection(pair(sshd))
    expect([error instanceof SetupError, error.code, error.message]).toEqual([true, "pair", "the tablet did not take the key: no space"])
  }, { asHome: true })
})

test("the password goes only to a tablet whose key was checked", async () => {
  let error = await rejection(pairTablet({ password: "secret", host: "root@127.0.0.1" }))
  expect(error.message).toBe("pairTablet needs hostKey for a host that is not USB_HOST")
  await withSshd(async sshd => {
    let refused = await rejection(pair(sshd, { hostKey: () => false }))
    expect(refused.code).toBe("host-key")
    let twoLines = await rejection(pair(sshd, { comment: "my app\nssh-ed25519 AAAA" }))
    expect(twoLines.message).toBe("comment must be one line")
  }, { asHome: true })
})

test("findWifi turns on SSH over WiFi, and gives the address where it can log in", async app => {
  await withSshd(async ({ host, port, pairing, dir }) => {
    let ssh = { ...loginOptions(pairing), port }
    let program = (name: string, script: string) => sh('printf "#!/bin/sh\\n%s\\n" "$2" > "$1"; chmod +x "$1"', `${dir}/bin/${name}`, script)

    await program("ip", "exit 1")
    expect(await findWifi(ssh, { host })).toEqual({ address: null, reason: "no-wifi" })
    await program("ip", `[ "$*" = "-4 addr show wlan0" ] && echo "    inet 127.0.0.1/24 brd 127.0.0.255 scope global wlan0"`)
    // An older version of the tablet's software has no rm-ssh-over-wlan.
    expect(await findWifi(ssh, { host, turnOn: true })).toEqual({ address: "127.0.0.1" })
    await program("rm-ssh-over-wlan", 'echo "$1" > ~/wlan')
    expect(await findWifi(ssh, { host })).toEqual({ address: "127.0.0.1" })
    expect(await file(`${dir}/wlan`).exists()).toBe(false)
    expect(await findWifi(ssh, { host, turnOn: true })).toEqual({ address: "127.0.0.1" })
    expect(await file(`${dir}/wlan`).text()).toBe("on\n")
    await program("rm-ssh-over-wlan", "echo no >&2; exit 1")
    expect(await findWifi(ssh, { host, turnOn: true })).toEqual({ address: null, reason: "not-allowed" })

    // Nothing answers there.
    await program("ip", 'echo "inet 127.0.0.2/24"')
    let found: Wifi | undefined
    void findWifi(ssh, { host }).then(f => (found = f))
    await app.until(() => found !== undefined) // the retries wait on app time
    expect(found).toEqual({ address: null, reason: "unreachable" })
  }, { asHome: true })
})

test("findWifi rejects when the tablet does not answer by USB", async () => {
  await withSshd(async ({ port, pairing }) => {
    let error = await rejection(findWifi({ ...loginOptions(pairing), port }, { host: "root@127.0.0.2" }))
    expect(error.code).toBe("unreachable")
  }, { asHome: true })
})

test("only an older server needs an update", () => {
  let [major, minor, patch] = SERVER_VERSION.split(".").map(Number)
  expect(serverState({ server: SERVER_VERSION })).toBe("current")
  expect(serverState({ server: "0.9.0" })).toBe("older") // not newer: 9 is less than 10
  expect(serverState({ server: `${major}.${minor}.${patch + 1}` })).toBe("newer")
  expect(serverState({ server: `${major}.${minor + 1}.0` })).toBe("newer")
  expect(serverState({ server: `${major + 1}.0.0` })).toBe("newer")
  expect(serverState({ server: "fake" })).toBe("current")
})

/** A link that is connected to a fake tablet with an old server. */
async function oldTablet(app: Parameters<Parameters<typeof test>[1]>[0], options: FakeServerOptions = {}) {
  let hello = { server: "0.9.0" }
  options = { hello, ...options }
  let fake = fakeServer(options)
  let link!: TabletLink
  await app.mount(() => {
    link = createTabletLink({ hosts: () => ["tablet"], spawn: fake.spawn, log: () => {}, remoteCommand: "/opt/remlink/run.sh" })
    return <view />
  })
  link.connect()
  await app.until(() => link.isConnected())
  return { fake, link, hello, options }
}

test("an update resolves when the new server has started", async app => {
  let { fake, link, hello } = await oldTablet(app)
  expect(link.remoteCommand).toBe("/opt/remlink/run.sh")
  let hosts: string[] = []
  let done = await updateWith(link, async host => {
    hosts.push(host)
    hello.server = SERVER_VERSION
  })
  expect(hosts).toEqual(["tablet"])
  expect(done.server).toBe(SERVER_VERSION)
  await app.settle()
  expect(link.isConnected()).toBe(true)
  expect(fake.sessions.length).toBe(2)
  expect(fake.sessions[0].received.at(-1)).toEqual({ type: "bye" })
})

test("an installation that fails leaves the old session as it is", async app => {
  let { fake, link } = await oldTablet(app)
  let error = await rejection(updateWith(link, async () => { throw new SetupError("copy", "full") }))
  expect(error.code).toBe("copy")
  await app.settle()
  expect(link.isConnected()).toBe(true)
  expect(fake.sessions.length).toBe(1)
})

test("an update fails when the old server still answers, or none does", async app => {
  let installed = { server: "0.9.0" }
  let up = true
  let { link } = await oldTablet(app, { hello: installed, reachable: () => up })
  let old = await rejection(updateWith(link, async () => {}))
  expect([old.code, old.message]).toEqual(["start", "the tablet still runs server 0.9.0"])
  await app.settle()
  let gone = await rejection(updateWith(link, async () => void (up = false)))
  expect(gone.code).toBe("start")
  expect(gone.message.split(":")[0]).toBe("tablet") // the error of the link, with its host
})

test("a tablet that the user disconnects during an update stays disconnected", async app => {
  let { fake, link } = await oldTablet(app)
  let error = await rejection(updateWith(link, async () => link.disconnect()))
  expect([error.code, error.message]).toEqual(["start", "the link was disconnected during the update"])
  await app.settle()
  expect(link.status().state).toBe("idle")
  expect(fake.sessions.length).toBe(1)
  expect((await rejection(updateWith(link, async () => {}))).message).toBe("the link is not connected")
})

test("a link that is disposed during the installation does not connect again", async app => {
  let { fake, link } = await oldTablet(app)
  let error = await rejection(updateWith(link, async () => link.dispose()))
  expect(error.code).toBe("start")
  await app.settle()
  expect(fake.sessions.length).toBe(1)
  expect(link.status().state).toBe("idle")
})

test("a link that is disposed while the new server starts ends the update", async app => {
  let { fake, link, options } = await oldTablet(app)
  let failed = rejection(updateWith(link, async () => void (options.greet = false)))
  await app.until(() => fake.sessions.length === 2)
  link.dispose()
  expect((await failed).code).toBe("start")
  link.connect()
  await app.settle()
  expect(fake.sessions.length).toBe(2)
})

test("a signal stops the wait for the new server", async app => {
  let { fake, link, options } = await oldTablet(app)
  let stop = new AbortController()
  let failed = rejection(updateWith(link, async () => void (options.greet = false), stop.signal))
  await app.until(() => fake.sessions.length === 2)
  stop.abort(new Error("too long"))
  expect((await failed).message).toBe("too long")
})

test("the example starts with the setup, and asks for a password", async app => {
  let root = await app.load(() => import("../examples/setup.tsx"))
  await app.until(() => root.findAll({ text: "Set up your tablet" }).length > 0)
  await app.frame()
  expect(root.find({ text: "Set up" }).visible).toBe(true)
})
