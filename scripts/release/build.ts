/**
 * Build the npm packages for a release into dist/npm/:
 *   shipdeck-cli-<platform>/  one compiled binary each (os/cpu/libc set so npm installs only the right one)
 *   shipdeck-cli/             the launcher users install; it runs the binary for their machine
 *
 * usage: bun scripts/release/build.ts [--only darwin-arm64,linux-x64]
 * Cross-compiling needs every OpenTUI native package: run `bun install --os='*' --cpu='*'` first.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { LAUNCHER, platformPackage, TARGETS } from "./targets"

const root = join(import.meta.dir, "../..")
const out = join(root, "dist/npm")
const pkg = await Bun.file(join(root, "package.json")).json()
const version: string = pkg.version
const onlyArg = process.argv.indexOf("--only")
const only = onlyArg > 0 ? new Set((process.argv[onlyArg + 1] ?? "").split(",")) : undefined
const targets = TARGETS.filter((t) => !only || only.has(t.pkg))

const shared = {
  version,
  license: "MIT",
  author: pkg.author,
  homepage: pkg.homepage,
  repository: pkg.repository,
  bugs: pkg.bugs,
}

rmSync(out, { recursive: true, force: true })

for (const t of targets) {
  const name = platformPackage(t)
  const dir = join(out, name)
  const nativePkg = join(root, "node_modules/@opentui", `core-${t.os}-${t.cpu}${t.libc === "musl" ? "-musl" : ""}`)
  if (!existsSync(nativePkg)) {
    throw new Error(`${nativePkg} is missing. Run: bun install --os='*' --cpu='*'`)
  }
  mkdirSync(join(dir, "bin"), { recursive: true })
  const exe = join(dir, "bin", t.os === "win32" ? "shipdeck.exe" : "shipdeck")
  const args = ["build", "--compile", "--minify", `--target=${t.bun}`, "src/cli/main.ts", "--outfile", exe]
  // OpenTUI picks glibc or musl from this variable at run time; baking it in keeps the other library out.
  if (t.libc) args.push("--define", `process.env.OPENTUI_LIBC="${t.libc}"`)
  const build = Bun.spawnSync(["bun", ...args], { cwd: root, stdout: "inherit", stderr: "inherit" })
  if (!build.success) throw new Error(`bun build failed for ${t.pkg}`)

  // OpenTUI's native library bundles FFmpeg and others; their licences must travel with the binary.
  mkdirSync(join(dir, "licenses"), { recursive: true })
  for (const f of readdirSync(nativePkg)) {
    if (/^(LICENSE|AUTHORS|PATENTS|FFMPEG)/.test(f)) cpSync(join(nativePkg, f), join(dir, "licenses", `opentui-${f}`))
  }
  cpSync(join(root, "LICENSE"), join(dir, "LICENSE"))
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name,
        ...shared,
        description: `The ShipDeck binary for ${t.pkg}. Install ${LAUNCHER} instead.`,
        license: "MIT AND LGPL-2.1-or-later",
        os: [t.os],
        cpu: [t.cpu],
        ...(t.libc ? { libc: [t.libc] } : {}),
        files: ["bin", "licenses", "LICENSE"],
        preferUnplugged: true,
      },
      null,
      2,
    )}\n`,
  )
  writeFileSync(
    join(dir, "README.md"),
    `# ${name}\n\nThe ShipDeck binary for ${t.pkg}. Install [\`${LAUNCHER}\`](https://www.npmjs.com/package/${LAUNCHER}) instead.\n`,
  )
}

// The launcher: a tiny Node script plus every platform package as an optional dependency.
const launcher = join(out, LAUNCHER)
mkdirSync(join(launcher, "bin"), { recursive: true })
cpSync(join(root, "npm/launcher/bin/shipdeck.js"), join(launcher, "bin/shipdeck.js"))
cpSync(join(root, "README.md"), join(launcher, "README.md"))
cpSync(join(root, "LICENSE"), join(launcher, "LICENSE"))
writeFileSync(
  join(launcher, "package.json"),
  `${JSON.stringify(
    {
      name: LAUNCHER,
      ...shared,
      description: pkg.description,
      keywords: pkg.keywords,
      bin: { shipdeck: "bin/shipdeck.js" },
      files: ["bin", "README.md", "LICENSE"],
      engines: { node: ">=18" },
      optionalDependencies: Object.fromEntries(TARGETS.map((t) => [platformPackage(t), version])),
    },
    null,
    2,
  )}\n`,
)

console.log(`\nBuilt ${targets.length} platform package(s) and ${LAUNCHER}@${version} in dist/npm`)
