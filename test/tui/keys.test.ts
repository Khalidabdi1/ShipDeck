import { expect, test } from "bun:test"
import { keyName } from "../../src/tui/app/keys"

test("shifted symbols resolve to the character they type, in every keyboard mode", () => {
  expect(keyName({ name: "?", sequence: "?", shift: false })).toBe("?") // legacy terminal
  expect(keyName({ name: "/", sequence: "/", shift: true })).toBe("?") // kitty, no alternate keys
  expect(keyName({ name: "/", sequence: "?", shift: true })).toBe("?") // kitty, alternate keys
  expect(keyName({ name: "5", sequence: "5", shift: true })).toBe("%")
  expect(keyName({ name: "/", sequence: "/", shift: false })).toBe("/")
  expect(keyName({ name: "p", sequence: "p", shift: false })).toBe("p")
  expect(keyName({ name: "return", sequence: "\r", shift: false })).toBe("return")
})
