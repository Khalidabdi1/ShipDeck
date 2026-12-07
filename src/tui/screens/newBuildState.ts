import type { Deck } from "../../core/model"

/** The four pickers on the New build screen (Doop frame 03), in reading order. */
export type NewBuildColumn = "platform" | "profile" | "runner" | "after"
export const NEW_BUILD_COLUMNS: NewBuildColumn[] = ["platform", "profile", "runner", "after"]

export interface PickerOption {
  value: string
  label: string
  hint: string
  disabled?: boolean
}

export interface NewBuildState {
  focus: NewBuildColumn
  platform: string
  profile: string
  runner: string
  after: string
}

export function newBuildOptions(deck: Deck): Record<NewBuildColumn, PickerOption[]> {
  const local = deck.runners.find((r) => r.kind === "local")
  const info = deck.profileInfo ?? {}
  return {
    platform: [
      { value: "ios", label: "iOS", hint: local?.xcode ? `Xcode ${local.xcode}` : "needs a Mac" },
      { value: "android", label: "Android", hint: deck.project.gradle ? `Gradle ${deck.project.gradle}` : "Gradle" },
      { value: "all", label: "Both", hint: "run in parallel" },
    ],
    profile: deck.profiles.map((name) => {
      const p = info[name]
      const hint = !p
        ? ""
        : p.devClient
          ? "dev client"
          : p.distribution === "store"
            ? "ipa / aab"
            : p.distribution === "simulator"
              ? "simulator"
              : "ad-hoc / apk"
      return { value: name, label: name, hint }
    }),
    // This machine first, then remotes in config order (Doop frame 03).
    runner: [...deck.runners]
      .sort((a, b) => Number(b.kind === "local") - Number(a.kind === "local"))
      .map((r) => ({
        value: r.id,
        label: r.id,
        hint:
          r.kind === "local"
            ? "this machine"
            : !r.online
              ? "ssh · offline"
              : r.os === "linux"
                ? "ssh · Android"
                : "ssh · iOS + Android",
        disabled: !r.online,
      })),
    after: [
      { value: "nothing", label: "nothing", hint: "keep artifact" },
      { value: "install", label: "install", hint: "on a device" },
      { value: "submit", label: "submit", hint: "to the stores" },
    ],
  }
}

export function initialNewBuild(deck: Deck): NewBuildState {
  const prod = deck.profiles.find((p) => deck.profileInfo?.[p]?.distribution === "store") ?? deck.profiles[0] ?? ""
  return { focus: "profile", platform: "all", profile: prod, runner: "local", after: "nothing" }
}

/** Arrow keys: ↑↓ change the choice in the focused column, ←→ move between columns. */
export function moveNewBuild(state: NewBuildState, deck: Deck, key: "up" | "down" | "left" | "right"): NewBuildState {
  const opts = newBuildOptions(deck)
  if (key === "left" || key === "right") {
    const i = NEW_BUILD_COLUMNS.indexOf(state.focus)
    const next =
      NEW_BUILD_COLUMNS[(i + (key === "right" ? 1 : NEW_BUILD_COLUMNS.length - 1)) % NEW_BUILD_COLUMNS.length]
    return { ...state, focus: next ?? state.focus }
  }
  const list = opts[state.focus].filter((o) => !o.disabled)
  const at = list.findIndex((o) => o.value === state[state.focus])
  const next = list[Math.min(list.length - 1, Math.max(0, at + (key === "down" ? 1 : -1)))]
  return next ? { ...state, [state.focus]: next.value } : state
}

/** The headless command that does the same thing, shown under the pickers. */
export function newBuildCommand(s: NewBuildState): string {
  const parts = ["shipdeck build", `-p ${s.platform}`, `--profile ${s.profile}`]
  if (s.runner !== "local") parts.push(`--runner ${s.runner}`)
  if (s.after === "submit") parts.push("--submit")
  if (s.after === "install") parts.push("--install")
  return parts.join(" ")
}
