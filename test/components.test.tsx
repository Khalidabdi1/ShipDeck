import { expect, test } from "bun:test"
import { RGBA, TextAttributes } from "@opentui/core"
import { testRender } from "@opentui/react/test-utils"
import { act, type ReactNode } from "react"
import {
  Actor,
  KeyHint,
  KeyHints,
  NavItem,
  Notice,
  Option,
  Pane,
  Platform,
  Progress,
  Rule,
  Status,
} from "../src/tui/components"
import { color } from "../src/tui/theme"

// biome-ignore lint/suspicious/noExplicitAny: React's act flag is not declared on globalThis
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false

async function capture(node: ReactNode, width: number, height: number) {
  const setup = await testRender(node, { width, height })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    return {
      rows: setup
        .captureCharFrame()
        .trimEnd()
        .split("\n")
        .map((row) => row.trimEnd()),
      lines: setup.captureSpans().lines,
    }
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
}

test("NavItem reserves the cursor gutter and shows zero counts", async () => {
  const { rows } = await capture(
    <box flexDirection="column">
      <NavItem label="Builds" active count={1} />
      <NavItem label="Updates" count={0} />
      <NavItem label="Settings" />
    </box>,
    16,
    3,
  )

  expect(rows).toEqual(["▌ Builds (1)", "  Updates (0)", "  Settings"])
})

test.each([
  { focused: false, border: color.line, title: color.muted },
  { focused: true, border: color.accent, title: color.accent },
])("Pane renders a rounded border and bold title with focused=$focused", async ({ focused, border, title }) => {
  const { rows, lines } = await capture(
    <Pane title="Builds (6)" focused={focused}>
      <text>Ready</text>
    </Pane>,
    20,
    3,
  )

  expect(rows).toEqual(["╭─ Builds (6) ─────╮", "│  Ready           │", "╰──────────────────╯"])
  expect(lines[0]?.spans.map(({ fg, attributes }) => [fg.toInts(), attributes])).toEqual([
    [RGBA.fromHex(border).toInts(), 0],
    [RGBA.fromHex(title).toInts(), TextAttributes.BOLD],
    [RGBA.fromHex(border).toInts(), 0],
  ])
})

test("KeyHint and KeyHints use one space within a hint and three between hints", async () => {
  const { rows } = await capture(
    <box flexDirection="column">
      <KeyHint keyName="↵" label="open" />
      <KeyHints
        hints={[
          ["↑↓", "move"],
          ["q", "quit"],
        ]}
      />
    </box>,
    20,
    2,
  )

  expect(rows).toEqual(["↵ open", "↑↓ move   q quit"])
})

test("Status renders a glyph for every state", async () => {
  const { rows } = await capture(
    <box flexDirection="column">
      <Status state="ok" label="published" />
      <Status state="running" label="building" />
      <Status state="failed" label="gradle error" />
      <Status state="queued" label="waiting" />
      <Status state="canceled" label="canceled" />
    </box>,
    20,
    5,
  )

  expect(rows).toEqual(["✓ published", "◐ building", "✕ gradle error", "… waiting", "– canceled"])
})

test("Platform renders the iOS and Android labels", async () => {
  const { rows } = await capture(
    <box flexDirection="column">
      <Platform os="ios" />
      <Platform os="android" />
    </box>,
    6,
    2,
  )

  expect(rows).toEqual(["iOS", "AND"])
})

test("Progress renders the gradient fill and dotted track", async () => {
  const { rows, lines } = await capture(
    <box flexDirection="column">
      <Progress percent={0} width={6} />
      <Progress percent={50} width={6} />
      <Progress percent={100} width={6} />
    </box>,
    6,
    3,
  )

  expect(rows).toEqual(["╌╌╌╌╌╌", "███╌╌╌", "██████"])
  const partial = lines[1]?.spans
  expect(partial?.map(({ text }) => text)).toEqual(["█", "█", "█", "╌╌╌"])
  expect(partial?.[0]?.fg.toInts()).toEqual(RGBA.fromHex(color.accentDim).toInts())
  expect(partial?.[2]?.fg.toInts()).toEqual(RGBA.fromHex(color.accent).toInts())
  expect(partial?.[3]?.fg.toInts()).toEqual(RGBA.fromHex(color.line).toInts())
})

test("Option shows the selected cursor and aligns hints", async () => {
  const { rows, lines } = await capture(
    <box flexDirection="column">
      <Option label="production" hint="App stores" selected />
      <Option label="preview" hint="Internal builds" />
      <Option label="development" />
    </box>,
    36,
    3,
  )

  expect(rows).toEqual(["❯ ◉ production   App stores", "  ○ preview      Internal builds", "  ○ development"])
  expect(lines[0]?.spans.find(({ text }) => text === "production")?.attributes).toBe(TextAttributes.BOLD)
})

test("Notice draws a bar beside each body and action line", async () => {
  const { rows } = await capture(
    <box flexDirection="column">
      <Notice
        tone="error"
        title="Build failed"
        body={"Check Gradle.\nSee the logs."}
        actions={[
          ["r", "retry"],
          ["l", "logs"],
        ]}
      />
      <Notice tone="warn" title="Credentials expire" body="Renew soon." />
      <Notice tone="info" title="Build queued" body="Waiting for a runner." />
    </box>,
    32,
    8,
  )

  expect(rows).toEqual([
    "▎ Build failed",
    "▎ Check Gradle.",
    "▎ See the logs.",
    "▎ r retry   l logs",
    "▎ Credentials expire",
    "▎ Renew soon.",
    "▎ Build queued",
    "▎ Waiting for a runner.",
  ])
})

test("Actor renders the marker for each kind", async () => {
  const { rows } = await capture(
    <box flexDirection="column">
      <Actor kind="agent" name="release agent" />
      <Actor kind="ci" name="GitHub Actions" />
      <Actor kind="human" name="Kai" />
    </box>,
    20,
    3,
  )

  expect(rows).toEqual(["◆ release agent", "◇ GitHub Actions", "@ Kai"])
})

test("Rule spans its parent's inner width", async () => {
  const { rows } = await capture(
    <box width={10} paddingX={1}>
      <Rule />
    </box>,
    16,
    1,
  )

  expect(rows).toEqual([" ────────"])
})
