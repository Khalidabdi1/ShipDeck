import { expect, test } from "bun:test"
import { run, VERSION } from "../src/cli/run"

test("--version prints the package version", async () => {
  expect(typeof VERSION).toBe("string")
  expect(await run(["--version"])).toBe(0)
})
