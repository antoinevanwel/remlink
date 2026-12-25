import { test, expect } from "bun:test"
import { dirname, join, relative, resolve } from "node:path"

// remlink works without SolidRT: only the bridge, src/solidrt/, may import
// it (@solidrt/*, solid-js, the runtime's flux: modules), and nothing else
// may import the bridge, so no other entry point reaches SolidRT through it.

const ROOT = resolve(import.meta.dir, "..")
const BRIDGE = join(ROOT, "src", "solidrt")

/** The module specifiers `source` imports or re-exports, static or dynamic. */
function specifiers(source: string): string[] {
  let found: string[] = []
  for (let m of source.matchAll(/\b(?:import|export)\b[^;"'`]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(?\s*["']([^"']+)["']/g)) found.push(m[1] ?? m[2])
  return found
}

test("the specifier scan sees every form of import", () => {
  let source = [
    `import { a } from "a"`,
    `import type { B } from 'b'`,
    `export { c } from "c"`,
    `export * from "d"`,
    `import "e"`,
    `let f = await import("f")`,
    `import {\n  g,\n  type G,\n} from "g"`,
  ].join("\n")
  expect(specifiers(source)).toEqual(["a", "b", "c", "d", "e", "f", "g"])
})

test("nothing outside src/solidrt/ imports SolidRT or the bridge", async () => {
  let offending: string[] = []
  for (let dir of ["src", "test", "device/tools"]) {
    for (let path of new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: join(ROOT, dir), absolute: true })) {
      if (path.startsWith(BRIDGE + "/")) continue
      for (let spec of specifiers(await Bun.file(path).text())) {
        let solidrt = /^(@solidrt\/|solid-js|@solidjs\/|flux:|sol:)/.test(spec) || spec === "remlink/solidrt"
        let bridge = spec.startsWith(".") && (resolve(dirname(path), spec) + "/").startsWith(BRIDGE + "/")
        if (solidrt || bridge) offending.push(`${relative(ROOT, path)}: ${spec}`)
      }
    }
  }
  expect(offending).toEqual([])
})
