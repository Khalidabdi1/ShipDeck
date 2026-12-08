#!/usr/bin/env node
// Runs the ShipDeck binary built for this machine. npm installs only the matching
// platform package (os/cpu/libc in its package.json), so we just find it and hand over.

const { spawnSync } = require("node:child_process")
const { existsSync } = require("node:fs")
const path = require("node:path")

function isMusl() {
  if (process.platform !== "linux") return false
  try {
    return !process.report.getReport().header.glibcVersionRuntime
  } catch {
    return existsSync("/etc/alpine-release")
  }
}

// Windows is published as "windows-x64": npm refuses the name shipdeck-cli-win32-x64.
const os = process.platform === "win32" ? "windows" : process.platform
const suffix = `${os}-${process.arch}${isMusl() ? "-musl" : ""}`
const pkg = `shipdeck-cli-${suffix}`
const exe = process.platform === "win32" ? "shipdeck.exe" : "shipdeck"

let binary = process.env.SHIPDECK_BINARY
if (!binary) {
  try {
    binary = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), "bin", exe)
  } catch {
    console.error(
      `ShipDeck has no build for ${suffix}, or npm skipped it.\n` +
        `Try reinstalling without --no-optional, or open an issue: https://github.com/Khalidabdi1/ShipDeck/issues`,
    )
    process.exit(1)
  }
}

const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" })
if (result.error) {
  console.error(`Could not start ${binary}: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? (result.signal ? 1 : 0))
