import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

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
