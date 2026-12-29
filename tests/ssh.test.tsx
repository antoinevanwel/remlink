import { expect, test, type TestApp } from "@solidrt/test"
import { file } from "flux:fs"
import type { HostKeyPin } from "flux:ssh"
import {
  createTabletLink,
  installServer,
  SetupError,
  spawnSsh,
  loginOptions,
  type ServerProcess,
  type SshOptions,
  type TabletLink,
} from "../src/solidrt/index.ts"
import { installFiles } from "../src/solidrt/install.ts"
import serverFile from "../device/bin/remlink-server" with { type: "binary" }
import launcherFile from "../device/run.sh" with { type: "binary" }
import { encodeHello } from "../src/protocol.ts"
import { rejection, sh, withSshd } from "./sshd.ts"

// spawnSsh and installServer against a real OpenSSH server on this computer
// (sshd.ts). The launcher is a shell script that plays device/run.sh and the
// server behind it.

const HELLO = encodeHello({ proto: 3, width: 1404, height: 1872, firmware: "3", server: "test" })

// Says HELLO, reads its stdin to the end as the server does, and must then
// put "restored" in the state file, however the session ended.
const LAUNCHER = `#!/bin/sh
dir=$(dirname "$0")
trap '' PIPE
restore() { echo restored >> "$dir/state"; }
trap restore EXIT
trap 'exit 1' HUP INT TERM
echo started >> "$dir/state"
echo "remlink-server: up" >&2
cat "$dir/hello"
cat > "$dir/received"
`

type Tablet = {
  host: string
  options: SshOptions
  /** The path of a file in the folder of the launcher. */
  path(name: string): string
  /** Starts the script `name` as the link does. */
  run(name: string): ServerProcess
  /** What the launcher wrote to its state file, once that has `n` lines. */
  state(n: number): Promise<string>
}

/** A test with a server of its own, which ends with it. */
function sshTest(name: string, body: (tablet: Tablet, app: TestApp) => Promise<void>) {
  test(name, app =>
    withSshd(async ({ host, port, dir, pairing }) => {
      let path = (name: string) => `${dir}/${name}`
      await file(path("hello")).write(HELLO)
      await file(path("state")).write("")
      await file(path("run.sh")).write(LAUNCHER)
      await file(path("fail.sh")).write("#!/bin/sh\necho 'run.sh: giving up' >&2\nexit 1\n")
      await sh('chmod +x "$1"/*.sh', dir)
      let options: SshOptions = { ...loginOptions(pairing), port }
      await body(
        {
          host,
          options,
          path,
          run: name => spawnSsh(options)({ host, command: path(name), sshArgs: [] }),
          state: n =>
            sh('for i in $(seq 50); do [ "$(wc -l < "$1/state")" -ge "$2" ] && break; sleep 0.1; done; tr "\\n" " " < "$1/state"', dir, String(n)),
        },
        app,
      )
    }),
  )
}

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
  let all = ""
  for await (let part of stream.pipeThrough(new TextDecoderStream())) all += part
  return all
}

/** The error of a link to the test server. */
async function linkError(app: TestApp, host: string, command: string, spawn: Parameters<typeof spawnSsh>[0]) {
  let link!: TabletLink
  await app.mount(() => {
    link = createTabletLink({ hosts: () => [host], spawn: spawnSsh(spawn), remoteCommand: command, log: () => {} })
    return <view />
  })
  link.connect()
  await app.until(() => link.status().state === "error")
  let status = link.status()
  link.disconnect()
  return status.state === "error" ? status.message : ""
}

sshTest("bytes go through the launcher, and its status comes at the end of stdin", async ({ run, path }) => {
  let proc = run("run.sh")
  let stderr = text(proc.stderr)
  let writer = proc.stdin.getWriter()
  let sent = new Uint8Array(3_000_000).map((_, i) => i * 31)
  await writer.write(sent)
  await writer.close()
  expect(new Uint8Array(await new Response(proc.stdout).arrayBuffer())).toEqual(HELLO)
  expect((await proc.status()).code).toBe(0)
  expect(await stderr).toBe("remlink-server: up\n")
  let received = new Uint8Array(await file(path("received")).arrayBuffer())
  expect(received.length).toBe(sent.length)
  expect(received.every((b, i) => b === sent[i])).toBe(true)
})

sshTest("kill() lets the launcher bring the tablet's UI back", async ({ run, state }) => {
  let proc = run("run.sh")
  await proc.stdout.getReader().read() // HELLO: the launcher runs
  proc.kill()
  expect(await proc.status()).toEqual({ code: 255 })
  expect(await state(2)).toBe("started restored")
})

sshTest("kill() during the login starts nothing", async ({ run, state }) => {
  let proc = run("run.sh")
  proc.kill()
  expect(await proc.status()).toEqual({ code: 255 })
  expect(await text(proc.stdout)).toBe("")
  expect(await text(proc.stderr)).toBe("")
  expect(await state(0)).toBe("")
})

sshTest("kill() during the check of the host key starts nothing", async ({ host, options, path, state }) => {
  let asked = Promise.withResolvers<void>()
  let answer = Promise.withResolvers<boolean>()
  let hostKey = () => (asked.resolve(), answer.promise)
  let proc = spawnSsh({ ...options, hostKey })({ host, command: path("run.sh"), sshArgs: [] })
  await asked.promise
  proc.kill()
  answer.resolve(true)
  expect(await proc.status()).toEqual({ code: 255 })
  expect(await state(0)).toBe("")
})

sshTest("kill() does not wait for options that never come", async ({ host, path }) => {
  let asked = Promise.withResolvers<void>()
  let never = () => (asked.resolve(), new Promise<never>(() => {}))
  let proc = spawnSsh(never)({ host, command: path("run.sh"), sshArgs: [] })
  await asked.promise
  proc.kill()
  expect(await proc.status()).toEqual({ code: 255 })
})

sshTest("a launcher that fails gives its code and its last words", async ({ run }) => {
  let proc = run("fail.sh")
  let stderr = text(proc.stderr)
  expect(await text(proc.stdout)).toBe("")
  expect((await proc.status()).code).toBe(1)
  expect(await stderr).toBe("run.sh: giving up\n")
})

sshTest("a link connects, and disconnects cleanly", async ({ host, options, path, state }, app) => {
  let link!: TabletLink
  await app.mount(() => {
    link = createTabletLink({ hosts: () => [host], spawn: spawnSsh(() => options), remoteCommand: path("run.sh"), log: () => {} })
    return <view />
  })
  // Not app.until: app time does not wait for a program on a server.
  let hello = new Promise(resolve => link.onHello(resolve))
  link.connect()
  await hello
  await app.settle()
  expect(link.isConnected()).toBe(true)
  link.disconnect()
  await app.advance(1600) // this launcher does not know BYE: the link kills the session
  expect(await state(2)).toBe("started restored")
})

sshTest("a tablet without the server is named as such", async ({ host, options, path }, app) => {
  expect(await linkError(app, host, path("nothing.sh"), options)).toBe(`${host}: remlink server not installed on the tablet`)
})

sshTest("another host key is refused", async ({ host, options, path }, app) => {
  let hostKey: HostKeyPin = { fingerprint: "SHA256:" + "A".repeat(43) }
  let error = await linkError(app, host, path("run.sh"), { ...options, hostKey })
  expect(/the host key SHA256:.* is not accepted/.test(error) || error).toBe(true)
})

sshTest("a key file that is not there is not a missing server", async ({ host, options, path }, app) => {
  let withKeyFile = async () => ({ ...options, auth: { privateKey: await file(path("no-key")).text() } })
  let error = await linkError(app, host, path("run.sh"), withKeyFile)
  expect(/No such file/.test(error) || error).toBe(true)
  expect(error.includes("not installed")).toBe(false)
})

const SERVER = new Uint8Array(3_000_000).map((_, i) => i * 31)
const bytes = (text: string) => new TextEncoder().encode(text)

sshTest("the installed files are complete, and a session can start them", async ({ host, options, path, run }) => {
  let remoteCommand = path("new/remlink/run.sh")
  await installFiles(host, () => options, { server: SERVER, launcher: bytes("#!/bin/sh\necho runs\n") }, { remoteCommand })
  let installed = new Uint8Array(await file(path("new/remlink/remlink-server")).arrayBuffer())
  expect(installed.length).toBe(SERVER.length)
  expect(installed.every((b, i) => b === SERVER[i])).toBe(true)
  expect(await sh('cd "$1"; ls; [ -x remlink-server ] && echo executable', path("new/remlink"))).toBe("remlink-server\nrun.sh\nexecutable")
  expect(await text(run("new/remlink/run.sh").stdout)).toBe("runs\n")
})

sshTest("a link installs what is missing, and connects to it", async ({ host, options, path, state }, app) => {
  let remoteCommand = path("1.2.3/run.sh")
  let link!: TabletLink
  await app.mount(() => {
    link = createTabletLink({
      hosts: () => [host],
      spawn: spawnSsh(options),
      remoteCommand,
      log: () => {},
      // The launcher of these tests, with its files in the folder above.
      install: (at, signal) => installFiles(at, options, { server: SERVER, launcher: bytes(LAUNCHER.replace('$(dirname "$0")', '$(dirname "$0")/..')) }, { remoteCommand, signal }),
    })
    return <view />
  })
  let hello = new Promise(resolve => link.onHello(resolve))
  link.connect()
  await hello
  expect(await sh('ls "$1"', path("1.2.3"))).toBe("remlink-server\nrun.sh")
  link.disconnect()
  await app.advance(1600)
  expect(await state(2)).toBe("started restored")
})

sshTest("installServer installs the server and the launcher of this package", async ({ host, options, path }) => {
  await installServer(host, options, { remoteCommand: path("new/run.sh") })
  let read = async (name: string) => new Uint8Array(await file(path(name)).arrayBuffer())
  expect(await read("new/run.sh")).toEqual(launcherFile)
  let installed = await read("new/remlink-server")
  expect(installed.length).toBe(serverFile.length)
  expect(installed.every((b, i) => b === serverFile[i])).toBe(true)
})

sshTest("an installation that stops halfway keeps the old server", async ({ host, options, path }) => {
  await file(path("remlink-server")).write("old")
  let stop = new AbortController()
  let files = { server: new Uint8Array(60_000_000), launcher: bytes("new") }
  let failed = rejection(installFiles(host, options, files, { remoteCommand: path("run.sh"), signal: stop.signal }))
  await sh('for i in $(seq 1000); do [ -s "$1" ] && exit; sleep 0.01; done; echo "no copy" >&2; exit 1', path("remlink-server.new"))
  stop.abort(new Error("the user left"))
  expect((await failed).message).toBe("the user left")
  expect(await file(path("remlink-server")).text()).toBe("old")
  expect(await file(path("run.sh")).text()).toBe(LAUNCHER)
})

test("an app whose bundler did not embed the files installs nothing", async () => {
  for (let server of ["./remlink-server-tegyhhz6.", new Uint8Array()] as Uint8Array[]) {
    let error = await rejection(installFiles("nowhere", () => { throw new Error("no login") }, { server, launcher: bytes("run") }))
    expect(error.message.startsWith("the app does not contain the files")).toBe(true)
  }
})

test("installServer refuses a path that the link could not start", async () => {
  for (let remoteCommand of ["run.sh", "/run.sh", "~/remlink/run.sh", "/home/my tablet/run.sh", "/home/$x/run.sh", "/home/root/"]) {
    let error = await rejection(installServer("nowhere", () => { throw new Error("no login") }, { remoteCommand }))
    expect(error.message).toBe(`remoteCommand must be a plain absolute path: ${remoteCommand}`)
  }
})

sshTest("a tablet that cannot take the server says why", async ({ host, options, path }) => {
  let error = await rejection(installServer(host, options, { remoteCommand: path("hello/run.sh") })) // `hello` is a file
  expect(error instanceof SetupError && error.code).toBe("copy")
  expect(/^could not install the server: mkdir: .*hello/.test(error.message) || error.message).toBe(true)
})
