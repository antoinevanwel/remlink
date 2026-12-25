// Writes docs/api/ from the doc comments in src/ (`bun run docs:api`).
// typedoc.json has the settings.

import { join, resolve } from "node:path"

const HERE = import.meta.dir
const OUT = resolve(HERE, "../../docs/api")

let typedoc = Bun.spawnSync([process.execPath, join(HERE, "node_modules/typedoc/bin/typedoc")], { cwd: HERE, stdio: ["ignore", "inherit", "inherit"] })
if (typedoc.exitCode !== 0) process.exit(typedoc.exitCode ?? 1)

// A required parameter has no default: TypeDoc writes `undefined` there.
for (let name of new Bun.Glob("*.md").scanSync(OUT)) {
  let file = Bun.file(join(OUT, name))
  await Bun.write(file, (await file.text()).replaceAll("| `undefined` |", "| - |"))
}
