import { expect, test } from "@solidrt/test"
import { file } from "flux:fs"
import { connect } from "flux:ssh"
import { findWifi, loginOptions, pairTablet, SetupError, type Wifi } from "../src/solidrt/index.ts"
import { pairWith } from "../src/solidrt/pairing.ts"
import { rejection, sh, withSshd, type Sshd } from "./sshd.ts"

// The setup of a tablet: the pairing and WiFi against a real OpenSSH server
// (sshd.ts). A server without root cannot check a password, so the first login
// is with a key here.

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

test("the example starts with the setup, and asks for a password", async app => {
  let root = await app.load(() => import("../examples/setup.tsx"))
  await app.until(() => root.findAll({ text: "Set up your tablet" }).length > 0)
  await app.frame()
  expect(root.find({ text: "Set up" }).visible).toBe(true)
})
