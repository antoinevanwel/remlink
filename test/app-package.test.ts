import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

// The package in an app, as a dependency: SolidRT's bundler treats a module in
// node_modules in a different way from one of the app, so the tests in tests/
// do not show what an app gets. This packs remlink, puts the package in the
// node_modules of an app, and lets that app install the server on a real SSH
// server. It needs the built server, and `sshd` on the PATH.

const ROOT = resolve(import.meta.dir, "..")
const ready = existsSync(join(ROOT, "device/bin/remlink-server")) && existsSync(join(ROOT, "node_modules/@solidrt/cli"))

test.skipIf(!ready)("an app that has the package installs the real server", () => {
  // In the repository, so that the app finds SolidRT in its node_modules.
  let app = mkdtempSync(join(ROOT, ".package-check-"))
  let run = (...args: string[]) => {
    let { exitCode, stdout, stderr } = Bun.spawnSync(args, { cwd: app, timeout: 60_000 })
    return { ok: exitCode === 0, output: `${stdout}${stderr}` }
  }
  try {
    let packed = Bun.spawnSync([process.execPath, "pm", "pack", "--destination", app], { cwd: ROOT })
    expect(packed.exitCode).toBe(0)
    let library = join(app, "node_modules/remlink")
    mkdirSync(library, { recursive: true })
    mkdirSync(join(app, "tests"))
    let [tgz] = Array.from(new Bun.Glob("*.tgz").scanSync(app))
    expect(run("tar", "-xzf", tgz, "-C", library, "--strip-components=1")).toEqual({ ok: true, output: "" })
    writeFileSync(join(app, "package.json"), `{ "name": "app", "type": "module", "private": true }`)
    writeFileSync(join(app, "tsconfig.json"), `{ "extends": "../tests/tsconfig.json", "include": ["."] }`)
    let source = readFileSync(join(ROOT, "tests/in-app/install.test.tsx"), "utf8")
    writeFileSync(join(app, "tests/install.test.tsx"), source.replace('"ROOT"', JSON.stringify(ROOT)).replace('"../sshd.ts"', JSON.stringify(join(ROOT, "tests/sshd.ts"))))
    let result = run(process.execPath, "x", "sol", "test", "tests/install.test.tsx")
    expect(result.ok ? "" : result.output).toBe("")
    expect(result.output).toContain("1 passed")
  } finally {
    rmSync(app, { recursive: true, force: true })
  }
}, 90_000)
