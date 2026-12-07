import { expect, test } from "bun:test"
import { RGBA, TextAttributes } from "@opentui/core"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { previews } from "../scripts/previews"
import { demoDeck } from "../src/core/demo"
import { App } from "../src/tui/app/App"
import { color } from "../src/tui/theme"

// biome-ignore lint/suspicious/noExplicitAny: React's act flag is not declared on globalThis
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false

test.each([
  {
    name: "credentials",
    focused: "Signing (5)",
    inactive: "Where they live",
    selected: "❯ iOS Distribution certificate · 8KQ2… … expiring in 12 days",
    copy: [
      "Credential Status Expires",
      "App Store profile · com.harbortid… ✓ valid Dec 2027",
      "Upload keystore · harbor-upload.j… ✓ valid 2051",
      "~/.shipdeck/vault",
    ],
    footer: "↑↓ Move g Generate r Renew u Upload file x Export tab Switch ? Keys",
  },
  {
    name: "devices",
    focused: "Devices (8)",
    selected: "❯ iOS Maya's iPhone 16 Pro · iOS 26.1 ✓ usb #39 dev",
    copy: [
      "Name Connection Installed",
      "CONNECTED NOW",
      "iPhone 17 simulator · iOS 26.1 ◐ booted —",
      "REGISTERED FOR AD-HOC (6 OF 100)",
      "Jonah's iPhone 15 · 00008120-7F… ✕ not in profile needs resign",
    ],
    footer: "↑↓ Move i Install build a Add device (QR) l Launch x Remove tab Switch ? Keys",
  },
  {
    name: "config",
    focused: "Project · shipdeck.json",
    inactive: "This machine · ~/.config/shipdeck/config.json",
    selected: "❯ build.production.runner auto (local for iOS, linux-01 for Androi…",
    copy: [
      "build.production.autoIncrement true",
      "notify.webhook slack · #releases (build finished / failed…",
      "Saved to ./shipdeck.json (commit it). Profiles also read from eas.json",
      'corners round (or "square", like torlink)',
    ],
    footer: "↑↓ Move enter Edit value e Open in $EDITOR v Validate tab Switch ? Keys",
  },
  {
    name: "env",
    focused: "Env · production",
    inactive: "Heads up",
    selected: "❯ EXPO_PUBLIC_API_URL https://api.harbortide.… public build+ota",
    copy: [
      "development preview production all profiles",
      "Name Value Kind Used",
      "SENTRY_AUTH_TOKEN ••••••••••••3f9a secret build",
      "EXPO_PUBLIC_* values ship inside the app",
    ],
    footer: "←→ Profile a Add enter Edit v Reveal 10s p Pull .env x Delete ? Keys",
  },
])("$name renders its Doop frame inside Shell", async ({ name, focused, inactive, selected, copy, footer }) => {
  const preview = previews[name]
  if (!preview) throw new Error(`Missing preview: ${name}`)
  const setup = await testRender(preview.node(), { width: preview.width, height: preview.height })

  try {
    await setup.renderOnce()
    await setup.renderOnce()
    const rows = setup.captureCharFrame().trimEnd().split("\n")
    const normalized = rows.map((row) => row.trim().replace(/ +/g, " "))
    const spans = setup.captureSpans().lines.flatMap((line) => line.spans)
    const title = (name: string) => spans.find((span) => span.text === ` ${name} `)

    expect(title(focused)?.fg.toInts()).toEqual(RGBA.fromHex(color.accent).toInts())
    if (inactive) expect(title(inactive)?.fg.toInts()).toEqual(RGBA.fromHex(color.muted).toInts())
    expect(normalized.some((row) => row.includes(selected))).toBe(true)
    for (const text of copy) expect(normalized.some((row) => row.includes(text))).toBe(true)
    expect(normalized.at(-1)).toBe(footer)
    expect(rows.at(-2)?.trim()).toBe("")

    if (name === "env") {
      expect(spans.find((span) => span.text === "production")?.attributes).toBe(
        TextAttributes.BOLD | TextAttributes.UNDERLINE,
      )
      expect(rows.join("\n")).not.toContain("demo-")
    }

    if (name === "config") {
      expect(spans.find((span) => span.text === "auto")?.bg.toInts()).toEqual(RGBA.fromHex(color.line).toInts())
    }
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})

test("App opens the four sections and switches Env profiles with the arrow keys", async () => {
  const setup = await testRender(<App deck={demoDeck()} />, { width: 112, height: 31 })

  try {
    for (const [key, title] of [
      ["4", "Signing (5)"],
      ["6", "Devices (8)"],
      ["9", "Project · shipdeck.json"],
      ["5", "Env · production"],
      ["ARROW_LEFT", "Env · preview"],
    ] as const) {
      await act(async () => {
        setup.mockInput.pressKey(key)
      })
      await setup.renderOnce()
      expect(setup.captureCharFrame()).toContain(`╭─ ${title} `)
    }
    expect(setup.captureCharFrame()).not.toContain("SENTRY_AUTH_TOKEN")
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})
