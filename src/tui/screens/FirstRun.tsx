import { TextAttributes } from "@opentui/core"
import type { Deck } from "../../core/model"
import { Option, Pane, Status } from "../components"
import { color } from "../theme"

export const firstRunOptions = [
  { id: "import", label: "Yes, import", hint: "writes shipdeck.json, eas.json untouched" },
  { id: "fresh", label: "Start fresh", hint: "one production profile" },
  { id: "skip", label: "Skip", hint: "just look around" },
] as const

export type FirstRunChoice = (typeof firstRunOptions)[number]["id"]

export function setupOptions(deck: Deck) {
  return deck.setup?.easProfileCount ? firstRunOptions : firstRunOptions.slice(1)
}

/** Doop frame 11 · Project setup. Width is the full content area in the sidebar-free shell. */
export function FirstRunScreen({
  deck,
  selected,
  width,
  error,
}: {
  deck: Deck
  selected: number
  width: number
  error?: string
}) {
  const local = deck.runners.find((runner) => runner.kind === "local")
  const folder = deck.project.root.split(/[/\\]/).filter(Boolean).at(-1) ?? deck.project.name
  const count = deck.setup?.easProfileCount ?? 0
  const androidSdk = deck.setup ? deck.setup.androidSdk : local?.androidSdk
  const checks = [
    {
      state: "ok",
      label: ["Expo app", deck.project.name, deck.project.sdk && `SDK ${deck.project.sdk}`].filter(Boolean).join(" · "),
      source: deck.setup?.appConfigFile ?? "",
    },
    {
      state: count ? "ok" : "queued",
      label: count ? `${count} build profile${count === 1 ? "" : "s"} found` : "No build profiles found",
      source: count ? "eas.json" : "",
    },
    {
      state: local?.xcode ? "ok" : "queued",
      label: local?.xcode ? `Xcode ${local.xcode} · this Mac can build iOS` : "Xcode not found",
      source: "local",
    },
    {
      state: androidSdk ? "ok" : "queued",
      label: androidSdk ? `Android SDK ${androidSdk}` : "Android SDK not found",
      source: androidSdk ? "local" : "add a runner later",
    },
  ] as const

  return (
    <box alignItems="center" flexDirection="column" width="100%">
      <box flexDirection="column" gap={1} width={Math.min(width, Math.max(65, Math.round(width * 0.79)))}>
        <Pane title={`Setting up ${folder}`}>
          <text fg={color.muted} flexShrink={0}>
            {"No "}
            <span fg={color.ink} attributes={TextAttributes.BOLD}>
              shipdeck.json
            </span>
            {" yet. Here's what's already in this folder:"}
          </text>
          <box height={1} flexShrink={0} />
          {checks.map(({ state, label, source }) => (
            <box key={label} flexDirection="row" justifyContent="space-between" flexShrink={0}>
              <Status state={state} label={label} />
              <text fg={color.muted}>{source}</text>
            </box>
          ))}
        </Pane>
        <Pane title="Next" focused>
          <text fg={color.ink} flexShrink={0}>
            {count ? "Import profiles from eas.json?" : "Create shipdeck.json?"}
          </text>
          {setupOptions(deck).map(({ id, label, hint }, index) => (
            <Option key={id} label={label} hint={hint} selected={index === selected} labelWidth={15} cursorGap={2} />
          ))}
          {error && (
            <text fg={color.err} flexShrink={0}>
              {error}
            </text>
          )}
        </Pane>
      </box>
    </box>
  )
}

export const firstRunHints = [
  ["↑↓", "Choose"],
  ["enter", "Continue"],
  ["q", "Quit"],
] as const
