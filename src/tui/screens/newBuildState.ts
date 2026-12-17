import { type Deck, type Framework, frameworkLabels, frameworkPlatforms, type Runner } from "../../core/model"

/** The four pickers on the New build screen (Doop frame 03), in reading order. */
export type NewBuildColumn = "platform" | "profile" | "runner" | "after"
export const NEW_BUILD_COLUMNS: NewBuildColumn[] = ["platform", "profile", "runner", "after"]

export interface PickerOption {
  value: string
  label: string
  hint: string
  disabled?: boolean
  /** Shown as one faint line, "label · reason", with no radio (Doop frame 25) */
  unavailable?: string
}

export interface NewBuildState {
  focus: NewBuildColumn
  platform: string
  profile: string
  runner: string
  after: string
}

/** Why a runner can't build this framework, or undefined when it can (Doop frame 25). */
export function runnerBlocker(r: Runner, framework: Framework): string | undefined {
  const needsIos = !frameworkPlatforms[framework].includes("android")
  const needsAndroid = !frameworkPlatforms[framework].includes("ios")
  const ios = r.os === "macos" && Boolean(r.xcode)
  const android = Boolean(r.jdk && r.androidSdk)
  if (framework === "exact" && !r.exact) return "exact not found"
  if (framework === "flutter" && !r.flutter) return "flutter not found"
  if (needsIos && !ios) return "no Xcode"
  if (needsAndroid && !android) return "no Android SDK"
  if (!ios && !android) return "no Xcode or Android SDK"
  return undefined
}

/** Profile hints for native and CLI frameworks, where the artifact is known (Doop frame 25). */
function nativeProfileHint(
  p: { distribution: "store" | "internal" | "simulator"; devClient?: boolean },
  platforms: string[],
): string {
  const ios = platforms.includes("ios")
  const android = platforms.includes("android")
  const both = ios && android
  if (p.distribution === "simulator") return ios ? "simulator .app" : "emulator .apk"
  if (p.distribution === "store") return both ? "store .ipa / .aab" : ios ? "App Store .ipa" : "Play .aab"
  return both ? "ad-hoc .ipa / .apk" : ios ? "ad-hoc .ipa" : "internal .apk"
}

export function newBuildOptions(deck: Deck): Record<NewBuildColumn, PickerOption[]> {
  const framework = deck.project.framework ?? "expo"
  const local = deck.runners.find((r) => r.kind === "local")
  const info = deck.profileInfo ?? {}
  if (framework === "expo") return expoOptions(deck, local, info)
  const platforms = frameworkPlatforms[framework]
  const name = frameworkLabels[framework]
  const ios = platforms.includes("ios")
  const android = platforms.includes("android")
  const toolHint = (os: "ios" | "android") =>
    os === "ios"
      ? local?.xcode
        ? `Xcode ${local.xcode}`
        : "needs a Mac"
      : local?.androidSdk
        ? `Android SDK ${local.androidSdk}`
        : "Gradle"
  return {
    platform: [
      ios
        ? { value: "ios", label: "iOS", hint: toolHint("ios") }
        : { value: "ios", label: "iOS", hint: "", unavailable: `not a ${name} target` },
      android
        ? { value: "android", label: "Android", hint: toolHint("android") }
        : { value: "android", label: "Android", hint: "", unavailable: `not a ${name} target` },
      ...(ios && android ? [{ value: "all", label: "Both", hint: "run in parallel" }] : []),
    ],
    profile: deck.profiles.map((profile) => {
      const p = info[profile]
      return { value: profile, label: profile, hint: p ? nativeProfileHint(p, platforms) : "" }
    }),
    runner: sortedRunners(deck).map((r) => {
      const blocker = r.online ? runnerBlocker(r, framework) : "offline"
      return {
        value: r.id,
        label: r.id,
        hint: r.kind === "local" ? "this machine" : `ssh · ${r.os === "linux" ? "Linux" : "macOS"}`,
        ...(blocker && { disabled: true, unavailable: blocker }),
      }
    }),
    after: [
      { value: "nothing", label: "nothing", hint: "keep artifact" },
      { value: "install", label: "install", hint: "on a device" },
      { value: "submit", label: "submit", hint: ios && android ? "to the stores" : ios ? "TestFlight" : "Google Play" },
    ],
  }
}

// This machine first, then remotes in config order (Doop frame 03).
function sortedRunners(deck: Deck): Runner[] {
  return [...deck.runners].sort((a, b) => Number(b.kind === "local") - Number(a.kind === "local"))
}

function expoOptions(
  deck: Deck,
  local: Runner | undefined,
  info: NonNullable<Deck["profileInfo"]>,
): Record<NewBuildColumn, PickerOption[]> {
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
    runner: sortedRunners(deck).map((r) => ({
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
  const platforms = frameworkPlatforms[deck.project.framework ?? "expo"]
  const platform = platforms.length > 1 ? "all" : (platforms[0] ?? "all")
  const runner = newBuildOptions(deck).runner.find((r) => !r.disabled)?.value ?? "local"
  return { focus: "profile", platform, profile: prod, runner, after: "nothing" }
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
  const list = opts[state.focus].filter((o) => !o.disabled && !o.unavailable)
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
