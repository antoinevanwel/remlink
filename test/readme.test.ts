import { afterAll, expect, test } from "bun:test"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

// The examples in the README and in docs/solidrt.md typecheck, and the links
// in the documents lead somewhere. The examples go to a folder in the repository, where `remlink/...` and the
// SolidRT packages resolve as they do in an app.

const ROOT = resolve(import.meta.dir, "..")

/**
 * What an example may use without declaring it, because the text or an
 * earlier example introduces it: its module and export. The name is
 * a value of the type `is`, or the export itself without one. With `only`,
 * just the examples that match it get the name: the landscape example says it
 * changes the button example, and any other has to declare these itself.
 */
const LANDSCAPE = /penToViewer/
const GIVEN: Record<string, { from: string; is?: string; only?: RegExp }> = {
  link: { from: "remlink/link", is: "Link" },
  tablet: { from: "remlink/solidrt", is: "TabletLink" },
  input: { from: "remlink/solidrt", is: "TabletInput" },
  mirror: { from: "remlink/solidrt", is: "TabletMirror" },
  palm: { from: "remlink/touch", is: "PalmFilter", only: LANDSCAPE },
  pen: { from: "remlink/targets", is: "PenRouter<string>", only: LANDSCAPE },
  touch: { from: "remlink/targets", is: "TouchRouter<string>", only: LANDSCAPE },
  video: { from: "@solidrt/core/gpu", is: "TextureId" },
  inkAreaWithout: { from: "remlink/targets", only: LANDSCAPE },
  createTabletInput: { from: "remlink/solidrt" },
  createTabletMirror: { from: "remlink/solidrt" },
  Strokes: { from: "remlink/solidrt" },
}
const GIVEN_AS: Record<string, string> = {
  gray: "Uint8Array",
  rgba: "Uint8Array",
  Page: "() => any",
  Buttons: "() => any",
}

type Example = { line: number; lang: string; code: string }

/** The fenced ts and tsx blocks, without the indent of a list they are in. */
function examples(md: string): Example[] {
  return Array.from(md.matchAll(/^( *)```(tsx?)\n([\s\S]*?)^\1```$/gm), m => ({
    line: md.slice(0, m.index).split("\n").length + 1,
    lang: m[2],
    code: m[3].replace(new RegExp(`^${m[1]}`, "gm"), ""),
  }))
}

/** The example as a module: what it leaves out declared, on one line ahead of it. */
function toModule({ lang, code }: Example): string {
  // Markup shown by itself, outside a component, becomes expressions.
  if (lang === "tsx") {
    code = code
      .trimEnd()
      .split("\n\n")
      .map(part => part.replace(/^<[A-Za-z][\s\S]*/m, markup => `;(${markup})`))
      .join("\n\n")
  }
  let names = code.replace(/\/\/.*|"[^"\n]*"/g, "")
  let leftOut = (name: string) =>
    new RegExp(`(?<![.\\w])${name}\\b`).test(names) && !new RegExp(`\\b(?:let|const|function)\\s+${name}\\b|import[^"]*\\b${name}\\b[^"]*from`).test(names)
  let given = Object.entries(GIVEN)
    .filter(([name, { only }]) => leftOut(name) && (!only || only.test(code)))
    .map(([name, { from, is }]) => `declare const ${name}: ${is ? "" : "typeof "}import(${JSON.stringify(from)}).${is ?? name};`)
  let givenAs = Object.entries(GIVEN_AS)
    .filter(([name]) => leftOut(name))
    .map(([name, type]) => `declare const ${name}: ${type};`)
  return `export {}; ${[...given, ...givenAs].join(" ")}\n${code}`
}

let dirs: string[] = []
afterAll(() => {
  for (let dir of dirs) rmSync(dir, { recursive: true, force: true })
})

/** Typechecks the examples in `page` under the options of `base`; what tsc says, with the page's lines. */
async function typecheck(page: string, base: string, types: string[]): Promise<string> {
  let list = examples(await Bun.file(join(ROOT, page)).text())
  if (list.length === 0) return `${page}: no examples found`
  let dir = mkdtempSync(join(ROOT, ".readme-check-"))
  dirs.push(dir)
  for (let e of list) await Bun.write(join(dir, `line${e.line}.${e.lang}`), toModule(e))
  await Bun.write(join(dir, "tsconfig.json"), JSON.stringify({ extends: join(ROOT, base), compilerOptions: { types }, include: ["*"], exclude: [] }))
  let tsc = Bun.spawnSync([process.execPath, "x", "tsc", "-p", dir, "--pretty", "false"], { cwd: ROOT })
  let out = tsc.stdout.toString() + tsc.stderr.toString()
  // Line 1 of a module is what toModule adds.
  return out.replace(/[^\s(]*line(\d+)\.tsx?\((\d+),/g, (_, at, line) => `${page}(${Number(at) + Number(line) - 2},`)
}

test("the README's examples typecheck", async () => {
  expect(await typecheck("README.md", "tsconfig.json", ["bun"])).toBe("")
}, 60_000)

test("the SolidRT examples typecheck", async () => {
  expect(await typecheck("docs/solidrt.md", "tests/tsconfig.json", ["@solidrt/flux-types", "@solidrt/cli"])).toBe("")
}, 60_000)

/** The anchors GitHub gives a page's headings. */
function anchors(md: string): Set<string> {
  let seen = new Map<string, number>()
  let ids = new Set<string>()
  for (let [, heading] of md.replace(/^( *)```[\s\S]*?^\1```$/gm, "").matchAll(/^#+ (.*)$/gm)) {
    let id = heading.toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replaceAll(" ", "-")
    let n = seen.get(id) ?? 0
    seen.set(id, n + 1)
    ids.add(n ? `${id}-${n}` : id)
  }
  return ids
}

test("the links in the documents lead somewhere", async () => {
  let broken: string[] = []
  let pages = ["README.md", "DEVELOPMENT.md", "docs/protocol.md", "docs/solidrt.md", ...Array.from(new Bun.Glob("docs/api/*.md").scanSync(ROOT))]
  for (let page of pages) {
    let md = await Bun.file(join(ROOT, page)).text()
    for (let [, link] of md.replace(/^( *)```[\s\S]*?^\1```$/gm, "").matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^https?:/.test(link)) continue
      let [path, anchor] = link.split("#")
      let target = path ? join(ROOT, dirname(page), path) : join(ROOT, page)
      let ok = existsSync(target)
      if (ok && anchor) {
        let to = await Bun.file(target).text()
        ok = anchors(to).has(anchor) || to.includes(`id="${anchor}"`)
      }
      if (!ok) broken.push(`${page}: ${link}`)
    }
  }
  expect(broken).toEqual([])
})
