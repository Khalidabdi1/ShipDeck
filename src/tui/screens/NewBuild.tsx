import { TextAttributes } from "@opentui/core"
import type { Deck } from "../../core/model"
import { Option, Pane } from "../components"
import { color } from "../theme"
import {
  NEW_BUILD_COLUMNS,
  type NewBuildColumn,
  type NewBuildState,
  newBuildCommand,
  newBuildOptions,
} from "./newBuildState"

const LABELS: Record<NewBuildColumn, string> = {
  platform: "PLATFORM",
  profile: "PROFILE",
  runner: "RUNNER",
  after: "AFTER BUILD",
}

const PLATFORM_NAMES: Record<string, string> = { ios: "iOS", android: "Android", all: "iOS + Android" }

/** Doop frame 03 · New build (n). */
export function NewBuildScreen({ deck, state, width }: { deck: Deck; state: NewBuildState; width: number }) {
  const opts = newBuildOptions(deck)
  const colWidth = Math.floor((width - 4) / 2)
  const next = deck.project.autoIncrement ? deck.project.buildNumber + 1 : deck.project.buildNumber
  const group = (col: NewBuildColumn) => (
    <box key={col} flexDirection="column" width={colWidth}>
      <text fg={state.focus === col ? color.accent : color.muted}>{LABELS[col]}</text>
      {opts[col].map((o) => (
        <Option key={o.value} label={o.label} hint={o.hint} selected={state[col] === o.value} />
      ))}
    </box>
  )
  const [a, b, c, d] = NEW_BUILD_COLUMNS as [NewBuildColumn, NewBuildColumn, NewBuildColumn, NewBuildColumn]
  return (
    <Pane title="New build" focused>
      <box flexDirection="row" gap={4}>
        {group(a)}
        {group(b)}
      </box>
      <box height={1} />
      <box flexDirection="row" gap={4}>
        {group(c)}
        {group(d)}
      </box>
      <box height={1} />
      <text fg={color.line}>{"╌".repeat(width)}</text>
      <text fg={color.muted}>
        {"Builds "}
        <span fg={color.ink} attributes={TextAttributes.BOLD}>
          {PLATFORM_NAMES[state.platform] ?? state.platform}
        </span>
        {" · "}
        <span fg={color.ink} attributes={TextAttributes.BOLD}>
          {state.profile}
        </span>
        {" · v"}
        <span fg={color.ink} attributes={TextAttributes.BOLD}>
          {deck.project.version}
        </span>
        {" · build "}
        <span fg={color.ink} attributes={TextAttributes.BOLD}>
          {String(next)}
        </span>
        {deck.project.autoIncrement ? " (auto-bumped)" : ""}
      </text>
      <text fg={color.muted}>
        {"Same as "}
        <span fg={color.accent}>{newBuildCommand(state)}</span>
      </text>
    </Pane>
  )
}

export const newBuildHints = [
  ["↑↓", "Choose"],
  ["←→", "Column"],
  ["enter", "Start build"],
  ["e", "Edit shipdeck.json"],
  ["esc", "Cancel"],
] as const
