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
    name: "submit",
    focused: "Submissions (2 active)",
    inactive: "Store accounts",
    selected: "❯ #41 Google Play · internal track ◐ uploading 78% 1m ago",
    copy: [
      "Build Destination Status Started",
      "harbor-2.4.0-118.aab · 38.2 MB · release notes from CHANGELOG.md",
      "#39 App Store Connect · TestFlight ◐ processing 3h ago",
      "Harbor.ipa · 61.7 MB · Apple is processing the binary (usually",
      "10–30 min)",
      "#37 Google Play · production 20% ✓ rolled out 2d ago",
      "#35 App Store Connect · review × rejected 4.3 5d ago",
      "iOS ASC API key · Harbor Tide Ltd ✓ valid key 7F2K…",
      "AND Play service account · uploader ✓ valid json",
    ],
    footer: "↑↓ Move n Submit a build t Track % Rollout enter Details tab Switch shift+/ Keys",
  },
  {
    name: "updates",
    focused: "Channels (3)",
    inactive: "production · history",
    selected: "❯ production 2.4.0 “Fix checkout total roundi… ████╌╌╌╌╌╌╌╌╌╌ 25%",
    copy: [
      "Channel Runtime Latest update Rollout",
      "preview 2.4.0 “New tide chart widget” · …",
      "staging 2.5.0 “Swap map provider” · 1d",
      "u_7c1e Fix checkout total rounding · 1,204 devices · 25% · 2h",
      "u_51a9 Hide promo banner on iPad · 3,870 devices · 100% · 3d",
      "u_0f42 Copy fixes on onboarding · 412 devices left · 6d",
    ],
    footer: "p Publish % Rollout b Roll back m Promote tab Switch shift+/ Keys",
  },
  {
    name: "publish-blocked",
    focused: "Publish update → production",
    inactive: "What changed natively · since build 118",
    copy: [
      "✓ JS bundle exported · ios 2.1 MB · android 2.2 MB 6s",
      "✓ Manifest signed with update key 0.2s",
      "× Native fingerprint matches runtime 2.4.0 blocked",
      "This update needs a new build, not OTA",
      "Native code changed since build 118. Phones on 2.4.0 would load JS that",
      "calls a module they don't have, and crash.",
      "n New build as 2.5.0 s Publish to staging (2.5.0) ! Force anyway",
      "fingerprint 9a1c4e… (2.4.0 builds) → e47b20… (this commit)",
      "+ expo-camera 17.0.2 new native module",
      "~ react-native-maps 1.20 → 1.22 iOS pod + gradle change",
      "~ app.json ios.infoPlist NSCameraUsageDescription added",
    ],
    footer: "n New build d Full fingerprint diff esc Cancel publish",
  },
  {
    name: "keys",
    focused: "Keys",
    copy: [
      "EVERYWHERE BUILDS & SUBMIT UPDATES & CREDENTIALS",
      "↑↓ ↔ Move n New build / submission p Publish update",
      "tab Next pane enter Open log b Roll back",
      "1–9 Jump to section r Retry m Promote channel",
      "/ Filter list c Cancel g Generate credential",
      "esc Back i Install on device r Renew",
      "q Quit % Rollout percent y Copy as CLI command",
    ],
    footer: "shift+/ Close esc Close",
  },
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
    footer: "↑↓ Move g Generate r Renew u Upload file x Export tab Switch shift+/ Keys",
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
    footer: "↑↓ Move i Install build a Add device (QR) l Launch x Remove tab Switch shift+/ Keys",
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
    footer: "↑↓ Move enter Edit value e Open in $EDITOR v Validate tab Switch shift+/ Keys",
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
    footer: "←→ Profile a Add enter Edit v Reveal 10s p Pull .env x Delete shift+/ Keys",
  },
  {
    name: "agents",
    focused: "Agents (3)",
    inactive: "claude-code · what it may do",
    selected: "❯ ◆ claude-code MCP · Maya's Mac built #42 iOS productio… ◐ working",
    copy: [
      "Agent Connected via Last action State",
      "◆ codex MCP · linux-01 built #40 Android previ… … idle",
      "◇ github-ci token · Actions submitted #37 to Play ·… … idle",
      "✓ Read builds, logs, devices always ✓ Start and retry builds always",
      "✓ Publish to preview / staging always … Submit to the stores asks you",
      "… Publish to production asks you × Read or export credentials never",
      "claude-code wants to submit #42 to TestFlight",
      "Reason it gave: “Deep-link crash is fixed in a91f3c2; send 2.4.0 (118) to",
      "testers.”",
      "y Approve n Deny enter See its session",
    ],
    footer: "a Add agent e Edit permissions p Pause x Revoke token shift+/ Keys",
  },
  {
    name: "agent-session",
    focused: "claude-code · session 7f3a",
    inactive: "Build #42 · provenance",
    copy: [
      "Started 14:01 by @ maya · task: “fix the deep-link crash and get it to",
      "14:01 ✓ logs Read crash report from build #41 (Android) and #39 …",
      "14:03 ✓ git Committed a91f3c2 “Fix deep-link crash on cold star…",
      "14:04 ✓ fingerprint Native code unchanged → build needed only for the i…",
      "14:04 ◐ build Started #42 iOS production on local · 62%",
      "14:05 ? submit Asked to send #42 to TestFlight · waiting for you",
      "started by ◆ claude-code for @ maya · session 7f3a",
      "source a91f3c2 on main · clean tree",
      "built on local · Xcode 26.1 · cache 3/4 hit",
      "signed with Distribution cert 8KQ2… (agent never sees the key)",
      "uploaded by not yet: waiting for approval",
    ],
    footer: "y Approve submit n Deny p Pause agent t Full transcript esc Back",
  },
  {
    name: "first-run",
    focused: "Next",
    inactive: "Setting up harbor-app",
    selected: "❯ ◉ Yes, import writes shipdeck.json, eas.json untouched",
    copy: [
      "No shipdeck.json yet. Here's what's already in this folder:",
      "✓ Expo app · Harbor · SDK 54 app.json",
      "✓ 3 build profiles found eas.json",
      "✓ Xcode 26.1 · this Mac can build iOS local",
      "… Android SDK not found add a runner later",
      "Import profiles from eas.json?",
      "○ Start fresh one production profile",
      "○ Skip just look around",
    ],
    footer: "↑↓ Choose enter Continue q Quit",
  },
  {
    name: "problems",
    focused: undefined,
    inactive: "Runners · local",
    copy: [
      "EVERY PROBLEM NAMES WHAT HAPPENED AND GIVES A KEY TO FIX IT",
      "╭─ Builds",
      "╭─ Runners ",
      "╭─ Submit",
      "╭─ Updates",
      "╭─ Anywhere",
      "No builds yet",
      "No runner online for Android",
      "App Store key expired",
      "Android SDK not found",
      "No channels yet",
      "You're offline",
      "n First build a Add runner",
      "r Retry ssh l Run locally",
      "u Upload new key o Open ASC",
      "i Install (2.1 GB) a Use remote",
      "s Set up updates",
      "q Show queue",
    ],
    footer: undefined,
  },
  {
    name: "builds-exact",
    focused: "Builds (4)",
    inactive: "Project",
    selected: "❯ 12 AND app-drop 0.3.0 (12) ◐ exact build 48% local @ maya 2m",
    copy: [
      "▌exact · Tidepool · com.tidepool.app · Expo Exact preview · v0.3.0 (12)",
      "runner local macOS 15.4 · Xcode 26.2 · exact 0.1",
      "OTA updates are Expo only · Exact apps ship through the stores",
      "10 AND app-drop 0.2.1 (10) ✕ exact not found local ◇ github-ci 1d",
    ],
    footer: "↑↓ Move n New build enter Logs r Retry i Install s Submit tab Switch shift+/ Keys",
  },
  {
    name: "newbuild-swift",
    focused: "New build",
    inactive: undefined,
    selected: "❯ ◉ iOS Xcode 26.2",
    copy: [
      "▌swift Pocketlog · Pocketlog.xcworkspace · scheme Pocketlog",
      "Android · not a Swift target",
      "○ development simulator .app",
      "❯ ◉ production App Store .ipa",
      "linux-01 · no Xcode",
      "❯ ◉ submit TestFlight",
      "Builds iOS · production · v1.8.0 · build 57 (auto-bumped) · via xcodebuild",
      "Same as shipdeck build -p ios --profile production --submit",
    ],
    footer: "↑↓ Choose ←→ Column enter Start build e Edit shipdeck.json esc Cancel",
  },
  {
    name: "runners",
    focused: "Runners (2 of 3 online)",
    inactive: "linux-01 · toolchain by framework",
    selected: "❯ linux-01 ci@10.0.4.21 ▌expo ▌kotlin ▌flutter ✓ idle",
    copy: [
      "Name Host Can build State",
      "local this Mac ▌expo ▌swift ▌kotlin ▌exact ▌flutter ◐ busy #42",
      "mac-mini build@mini.lan — ✕ unreachable",
      "▌expo ✓ Node 22.12 · JDK 21 · Android SDK 36",
      "▌swift × needs macOS and Xcode",
      "▌exact × exact not found get it: github.com/expo/exact",
      "▌kotlin ✓ JDK 21 · Android SDK 36",
    ],
    footer: "↑↓ Move a Add ssh host c Check toolchain w Wipe cache x Remove tab Switch shift+/ Keys",
  },
  {
    name: "first-run-exact",
    focused: "Next",
    inactive: "Setting up tidepool",
    selected: "❯ ◉ Yes, write it profiles app-drop + production",
    copy: [
      "✓ ▌exact Expo Exact app · Tidepool app.json + app.contract",
      "✓ iOS + Android · id com.tidepool.app app.json",
      "✓ Xcode 26.2 · this Mac can sign iOS builds local",
      "… exact CLI not found · builds need it github.com/expo/exact",
      "… OTA updates are Expo only · Exact ships via stores roadmap",
      "Write a shipdeck.json for this Exact app?",
      "○ Not Exact pick the framework yourself",
    ],
    footer: "↑↓ Choose enter Continue q Quit",
  },
  {
    name: "framework-states",
    focused: undefined,
    inactive: "Framework badge",
    selected: undefined,
    copy: [
      "▌exact app.json + app.contract",
      "▌swift .xcodeproj / .xcworkspace",
      "flutter isn't installed on local",
      "c Check again u Use linux-01",
      "Updates are Expo only",
      "2 Submit o Upload a file",
      "Xcode 26.2 is too old from April 2027",
      "enter Upload anyway esc Cancel",
    ],
    footer: undefined,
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

    if (focused) expect(title(focused)?.fg.toInts()).toEqual(RGBA.fromHex(color.accent).toInts())
    if (inactive) expect(title(inactive)?.fg.toInts()).toEqual(RGBA.fromHex(color.muted).toInts())
    if (selected) expect(normalized.some((row) => row.includes(selected))).toBe(true)
    for (const text of copy) expect(normalized.some((row) => row.includes(text))).toBe(true)
    if (footer) {
      expect(normalized.at(-1)).toBe(footer)
      expect(rows.at(-2)?.trim()).toBe("")
    } else if (name !== "framework-states") {
      expect(normalized.at(-1)).toMatch(/^╰─+/)
    }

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

test("App opens Submit, release notes, Updates and the blocked publish with their shortcuts", async () => {
  const setup = await testRender(<App deck={demoDeck()} />, { width: 112, height: 32, kittyKeyboard: true })

  try {
    for (const [key, copy] of [
      ["2", ["Submissions (2 active)", "❯  #41", "Submit a build"]],
      ["ARROW_DOWN", ["❯  #39"]],
      ["w", ["What's new · 2.4.0", "Store text · en-US", "enter Submit with notes"]],
      ["ESCAPE", ["Submissions (2 active)", "❯  #39"]],
      ["3", ["Channels (3)", "production · history"]],
      ["ARROW_DOWN", ["preview · history"]],
      ["ARROW_UP", ["production · history"]],
      ["p", ["Publish update → production", "esc Cancel publish"]],
      ["ESCAPE", ["Channels (3)", "production · history"]],
    ] as const) {
      await act(async () => {
        setup.mockInput.pressKey(key)
      })
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      for (const value of copy) expect(frame).toContain(value)
    }
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})

test("App opens Keys over a section and a detail page, and restores each when it closes", async () => {
  const setup = await testRender(<App deck={demoDeck()} />, { width: 112, height: 32, kittyKeyboard: true })

  try {
    for (const [key, visible, hidden] of [
      ["?", "╭─ Keys ", "Builds (6)"],
      ["2", "╭─ Keys ", "Submissions (2 active)"],
      ["?", "Builds (6)", "╭─ Keys "],
      ["3", "Channels (3)", "╭─ Keys "],
      ["p", "Publish update → production", "Channels (3)"],
      ["?", "╭─ Keys ", "Publish update → production"],
      ["ESCAPE", "Publish update → production", "╭─ Keys "],
      ["ESCAPE", "Channels (3)", "Publish update → production"],
    ] as const) {
      await act(async () => {
        setup.mockInput.pressKey(key)
      })
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      expect(frame).toContain(visible)
      expect(frame).not.toContain(hidden)
    }
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})

test("? opens Keys when a kitty-protocol terminal sends it as shift+/", async () => {
  // Ghostty, kitty and WezTerm send ESC[47;2u for "?" unless they also report alternate keys.
  const setup = await testRender(<App deck={demoDeck()} />, { width: 112, height: 32, kittyKeyboard: true })
  try {
    for (const shown of [true, false]) {
      await act(async () => {
        setup.mockInput.pressKey("/", { shift: true })
      })
      await setup.renderOnce()
      expect(setup.captureCharFrame().includes("╭─ Keys ")).toBe(shown)
    }
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})

test("App stays on Updates when there is no blocked publish", async () => {
  const deck = demoDeck()
  const setup = await testRender(<App deck={{ ...deck, pendingPublish: undefined }} initialSection="updates" />, {
    width: 112,
    height: 26,
  })

  try {
    await act(async () => {
      setup.mockInput.pressKey("p")
    })
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("╭─ Channels (3) ")
    expect(setup.captureCharFrame()).not.toContain("Publish update → production")
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})

test.each([
  ["y", "approved"],
  ["n", "denied"],
] as const)("App records %s as %s only for the selected demo agent", async (key, decision) => {
  const deck = demoDeck()
  const setup = await testRender(<App deck={deck} />, { width: 112, height: 31, kittyKeyboard: true })

  try {
    for (const [input, visible, hidden] of [
      ["7", "claude-code wants to submit #42 to TestFlight", "Builds (6)"],
      ["RETURN", "claude-code · session 7f3a", "what it may do"],
      ["ESCAPE", "claude-code wants to submit #42 to TestFlight", "Build #42 · provenance"],
      ["ARROW_DOWN", "codex · what it may do", "wants to submit"],
      [key, "codex · what it may do", "wants to submit"],
      ["RETURN", "No session recorded.", "claude-code · session 7f3a"],
      ["ESCAPE", "codex · what it may do", "No session recorded."],
      ["ARROW_UP", "claude-code wants to submit #42 to TestFlight", "codex · what it may do"],
      [key, "claude-code · what it may do", "wants to submit"],
      ["RETURN", `Asked to send #42 to TestFlight · ${decision}`, "waiting for you"],
      ["ESCAPE", "claude-code · what it may do", "wants to submit"],
    ] as const) {
      await act(async () => {
        setup.mockInput.pressKey(input)
      })
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      expect(frame).toContain(visible)
      expect(frame).not.toContain(hidden)
    }
    expect(deck.approvals).toHaveLength(1)
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})

test("App shows First Run instead of the deck and runs the selected setup choice", async () => {
  const deck = demoDeck()
  const choices: string[] = []
  const setup = await testRender(
    <App
      deck={deck}
      firstRun
      onFirstRunContinue={async (choice) => {
        choices.push(choice)
        return deck
      }}
    />,
    { width: 112, height: 28, kittyKeyboard: true },
  )

  try {
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Setting up harbor-app")
    expect(setup.captureCharFrame()).not.toContain("Builds (6)")
    await act(async () => {
      setup.mockInput.pressKey("ARROW_DOWN")
    })
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("❯  ◉ Start fresh")
    await act(async () => {
      setup.mockInput.pressEnter()
    })
    await setup.renderOnce()
    expect(choices).toEqual(["fresh"])
    expect(setup.captureCharFrame()).toContain("Builds (6)")
    expect(setup.captureCharFrame()).not.toContain("Setting up harbor-app")
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
})
