import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createLink, type LinkOptions, type LinkStatus } from "../src/link.ts"
import { fakeServer } from "../src/testing.ts"

// What must have the same version in a release. The server is not in git: it is
// checked only where device/build.sh has built it, and an old build then fails.

const ROOT = resolve(import.meta.dir, "..")
const read = (path: string) => readFileSync(join(ROOT, path))
const SERVER = "device/bin/remlink-server"
const built = existsSync(join(ROOT, SERVER))
const { version } = JSON.parse(read("package.json").toString())

test("the server's source, the package and the README have the same version", () => {
  expect(read("device/CMakeLists.txt").toString()).toContain(`project(remlink_server VERSION ${version} `)
  expect(read("README.md").toString()).toContain(`/releases/download/v${version}/remlink-${version}.tgz`)
})

test.skipIf(!built)("the built server has this version, is for the tablet, and has no debug information", () => {
  let server = read(SERVER)
  expect(server.includes(`\0${version}\0`)).toBe(true)
  expect(server.subarray(0, 4).toString("latin1")).toBe("\x7fELF")
  expect([server[4], server.readUInt16LE(18)]).toEqual([1, 40]) // 32 bits, ARM
  expect(server.length).toBeLessThan(500_000)
})

test("both sides have the same protocol version", async () => {
  let { PROTOCOL_VERSION } = await import("../src/protocol.ts")
  expect(read("device/src/protocol.h").toString()).toContain(`kVersion = ${PROTOCOL_VERSION};`)
  expect(read("docs/protocol.md").toString()).toContain(`protocol (version ${PROTOCOL_VERSION})`)
})

test("deploy.sh and the link use the same folder on the tablet", async () => {
  let { REMOTE_RUN } = await import("../src/link.ts")
  expect(REMOTE_RUN).toBe(`/home/root/remlink/${version}/run.sh`)
  // With stubs for what would reach a tablet.
  let dir = mkdtempSync(join(tmpdir(), "remlink-deploy-"))
  try {
    for (let name of ["ssh", "scp"]) writeFileSync(join(dir, name), `#!/bin/sh\necho "${name} $*" >> "${dir}/calls"\n`, { mode: 0o755 })
    let run = Bun.spawnSync(["sh", join(ROOT, "device/deploy.sh"), "tablet"], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REMLINK_SERVER: join(ROOT, "package.json") } })
    expect(run.stderr.toString()).toBe("")
    let calls = readFileSync(join(dir, "calls"), "utf8").trim().split("\n")
    expect(calls[0]).toBe(`ssh tablet mkdir -p /home/root/remlink/${version}`)
    expect(calls.at(-1)!.endsWith(`mv ${REMOTE_RUN}.new ${REMOTE_RUN}`)).toBe(true)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test("the README's install function lets the link deploy the server", async () => {
  // The function as it is in the README, with the script of this repository.
  let [, code] = /```ts\n(async function install[\s\S]*?)```/.exec(read("README.md").toString())!
  code = code.replace('"node_modules/remlink/device/deploy.sh"', JSON.stringify(join(ROOT, "device/deploy.sh")))
  // The tablet is a folder: stubs run the commands of ssh there, and copy for scp.
  let dir = mkdtempSync(join(tmpdir(), "remlink-install-"))
  let remote = `sed "s#/home/root#${dir}#g"`
  writeFileSync(join(dir, "ssh"), `#!/bin/sh\n[ -e "${dir}/full" ] && { echo "No space left on device" >&2; exit 1; }\nsh -c "$(echo "$2" | ${remote})"\n`, { mode: 0o755 })
  writeFileSync(join(dir, "scp"), `#!/bin/sh\ncp "$2" "$(echo "\${3#*:}" | ${remote})"\n`, { mode: 0o755 })
  // Bun.spawn gives a program the environment that Bun started with, so the
  // stubs go in here. REMLINK_SERVER: the test also runs without a built server.
  let env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, REMLINK_SERVER: join(ROOT, "package.json") }
  let withStubs = { spawn: (args: string[], options: object) => Bun.spawn(args, { ...options, env }) }
  let install = new Function("Bun", `${new Bun.Transpiler({ loader: "ts" }).transformSync(code)}; return install`)(withStubs) as LinkOptions["install"]
  let installed = join(dir, "remlink", version, "run.sh")
  let tablet = fakeServer({ get installed() { return existsSync(installed) } })
  let link = createLink({ hosts: () => ["tablet.invalid"], spawn: tablet.spawn, log: () => {}, install })
  let settled = () => new Promise<LinkStatus>(resolve => {
    let off = link.onStatus(s => {
      if (s.state !== "connected" && s.state !== "error") return
      off()
      resolve(s)
    })
    link.connect()
  })
  try {
    writeFileSync(join(dir, "full"), "")
    expect(await settled()).toEqual({ state: "error", message: "tablet.invalid: No space left on device", code: "not-installed" })
    link.disconnect()
    rmSync(join(dir, "full"))
    expect((await settled()).state).toBe("connected")
    expect(readFileSync(installed).equals(read("device/run.sh"))).toBe(true)
    expect(readFileSync(join(dir, "remlink", version, "remlink-server")).equals(read("package.json"))).toBe(true)
  } finally {
    link.dispose()
    rmSync(dir, { recursive: true })
  }
})
