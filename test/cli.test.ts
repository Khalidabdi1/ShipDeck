import { expect, test } from "bun:test"
import { run, VERSION } from "../src/cli/run"

test("--version prints the package version", async () => {
  expect(typeof VERSION).toBe("string")
  expect(await run(["--version"])).toBe(0)
})

test.each([
  [],
  ["-p", "windows", "--profile", "production"],
  ["-p", "ios"],
  ["--profile", "production"],
  ["-p", "all", "--profile"],
  ["-p", "android", "--profile", "production", "--submit"],
])("build returns 2 for invalid arguments %j", async (...args) => {
  expect(await run(["build", ...args])).toBe(2)
})
