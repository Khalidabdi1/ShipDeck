import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { demoDeck } from "../src/core/demo"
import { App } from "../src/tui/app/App"
import { stepCursor } from "../src/tui/focus"
import { color } from "../src/tui/theme"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false

test("stepCursor continues into the pane below, wraps, and skips empty panes", () => {
  expect(stepCursor([3, 2], { zone: 0, row: 1 }, 1)).toEqual({ zone: 0, row: 2 })
  expect(stepCursor([3, 2], { zone: 0, row: 2 }, 1)).toEqual({ zone: 1, row: 0 })
  expect(stepCursor([3, 2], { zone: 1, row: 1 }, 1)).toEqual({ zone: 0, row: 0 })
  expect(stepCursor([3, 2], { zone: 1, row: 0 }, -1)).toEqual({ zone: 0, row: 2 })
  expect(stepCursor([3, 2], { zone: 0, row: 0 }, -1)).toEqual({ zone: 1, row: 1 })
  expect(stepCursor([3, 0], { zone: 0, row: 2 }, 1)).toEqual({ zone: 0, row: 0 })
  expect(stepCursor([], { zone: 0, row: 0 }, 1)).toEqual({ zone: 0, row: 0 })
})

type Key = Parameters<Awaited<ReturnType<typeof testRender>>["mockInput"]["pressKey"]>[0]

async function deck(section?: Parameters<typeof App>[0]["initialSection"]) {
  const setup = await testRender(<App deck={demoDeck()} initialSection={section} />, {
    width: 112,
    height: 34,
    kittyKeyboard: true,
  })
  const press = async (...keys: Key[]) => {
    for (const key of keys) {
      await act(async () => {
        setup.mockInput.pressKey(key)
      })
    }
    await setup.renderOnce()
  }
  /** Colour of a pane title (or a sidebar label), as drawn. */
  const fg = (text: string) =>
    setup
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((span) => span.text.includes(text))
      ?.fg.toInts()
  const dispose = () =>
    act(async () => {
      await setup.dispose()
    })
  await setup.renderOnce()
  return { setup, press, fg, dispose }
}

const accent = RGBA.fromHex(color.accent).toInts()
const muted = RGBA.fromHex(color.muted).toInts()

test("↓ past the last agent moves into its permissions, and on round to the top", async () => {
  const { press, fg, setup, dispose } = await deck("agents")
  try {
    expect(fg(" Agents (3) ")).toEqual(accent)
    await press("ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN")
    expect(fg(" github-ci · what it may do ")).toEqual(accent)
    expect(fg(" Agents (3) ")).toEqual(muted)
    await press("ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN", "ARROW_DOWN")
    expect(fg(" Agents (3) ")).toEqual(accent)
    expect(setup.captureCharFrame()).toContain("claude-code · what it may do")
    await press("ARROW_UP")
    expect(fg(" claude-code · what it may do ")).toEqual(accent)
  } finally {
    await dispose()
  }
})

test("← and esc go to the sidebar, ↑↓ there change section, → comes back", async () => {
  const { press, fg, setup, dispose } = await deck()
  try {
    expect(fg(" Builds (6) ")).toEqual(accent)
    await press("ARROW_LEFT")
    expect(fg(" Builds (6) ")).toEqual(muted)
    expect(fg("▌")).toEqual(accent)
    await press("ARROW_DOWN")
    expect(setup.captureCharFrame()).toContain("Submissions (2 active)")
    await press("ARROW_UP", "ARROW_UP")
    expect(setup.captureCharFrame()).toContain("Project · shipdeck.json")
    await press("ARROW_RIGHT")
    expect(fg(" Project · shipdeck.json ")).toEqual(accent)
    expect(fg("▌")).toEqual(muted)
    await press("ESCAPE")
    expect(fg("▌")).toEqual(accent)
    await press("TAB")
    expect(fg(" Project · shipdeck.json ")).toEqual(accent)
    await press("TAB")
    expect(fg(" This machine · ~/.config/shipdeck/config.json ")).toEqual(accent)
    await press("TAB")
    expect(fg("▌")).toEqual(accent)
  } finally {
    await dispose()
  }
})

test("Env keeps ←→ for profiles; h goes to the sidebar", async () => {
  const { press, fg, setup, dispose } = await deck("env")
  try {
    await press("ARROW_LEFT")
    expect(setup.captureCharFrame()).toContain("Env · preview")
    await press("h")
    expect(fg("▌")).toEqual(accent)
  } finally {
    await dispose()
  }
})

test("Pages go back with ← as well as esc", async () => {
  const { press, setup, dispose } = await deck()
  try {
    await press("RETURN")
    expect(setup.captureCharFrame()).toContain("Build #42")
    await press("ARROW_LEFT")
    expect(setup.captureCharFrame()).toContain("Builds (6)")
  } finally {
    await dispose()
  }
})
