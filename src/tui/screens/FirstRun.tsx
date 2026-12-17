import { TextAttributes } from "@opentui/core"
import { type Deck, frameworkLabels, frameworkPlatforms, frameworkSupportsUpdates } from "../../core/model"
import { Framework, Option, Pane, Status } from "../components"
import { color } from "../theme"

export const firstRunOptions = [
  { id: "import", label: "Yes, import", hint: "writes shipdeck.json, eas.json untouched" },
  { id: "fresh", label: "Start fresh", hint: "one production profile" },
  { id: "skip", label: "Skip", hint: "just look around" },
] as const

export type FirstRunChoice = (typeof firstRunOptions)[number]["id"] | "write" | "other"

/** Profile names setup writes for each framework that isn't Expo (matches `starterConfig`). */
export const starterProfileNames = {
  exact: ["app-drop", "production"],
  native: ["development", "preview", "production"],
} as const

export function setupOptions(deck: Deck): readonly { id: FirstRunChoice; label: string; hint: string }[] {
  const framework = deck.project.framework ?? "expo"
  if (framework !== "expo") {
    const names = framework === "exact" ? starterProfileNames.exact : starterProfileNames.native
    const name = frameworkLabels[framework].replace(/^Expo /, "")
    return [
      { id: "write", label: "Yes, write it", hint: `profiles ${names.join(" + ")}` },
      { id: "other", label: `Not ${name}`, hint: "pick the framework yourself" },
      { id: "skip", label: "Skip", hint: "just look around" },
    ]
  }
  return deck.setup?.easProfileCount ? firstRunOptions : firstRunOptions.slice(1)
}

/** What "Not Exact" tells the user: the override lives in shipdeck.json (docs/CONFIG.md). */
export const frameworkOverrideHint =
  'Add "framework": "expo", "flutter", "swift" or "kotlin" to shipdeck.json, then open shipdeck again.'

type Check = { state: "ok" | "queued"; label: string; source: string; framework?: true }

/** Doop frame 27: the checks for a project that isn't Expo. */
function frameworkChecks(deck: Deck): Check[] {
  const framework = deck.project.framework ?? "expo"
  const p = deck.project
  const local = deck.runners.find((runner) => runner.kind === "local")
  const platforms = frameworkPlatforms[framework]
  const ids = [p.iosBundleId ?? (platforms.includes("ios") ? p.bundleId : undefined), p.androidPackage]
    .filter((id, i, all): id is string => Boolean(id) && all.indexOf(id) === i)
    .join(" / ")
  const source = {
    exact: "app.json + app.contract",
    flutter: "pubspec.yaml",
    swift: p.xcodeContainer ?? "Xcode project",
    kotlin: "settings.gradle",
    expo: "",
  }[framework]
  const checks: Check[] = [
    { state: "ok", label: `${frameworkLabels[framework]} app · ${p.name}`, source, framework: true },
    {
      state: ids ? "ok" : "queued",
      label: `${platforms.map((os) => (os === "ios" ? "iOS" : "Android")).join(" + ")} · id ${ids || "not set"}`,
      source: framework === "exact" ? "app.json" : source,
    },
  ]
  if (platforms.includes("ios"))
    checks.push({
      state: local?.xcode ? "ok" : "queued",
      label: local?.xcode ? `Xcode ${local.xcode} · this Mac can sign iOS builds` : "Xcode not found",
      source: "local",
    })
  if (platforms.includes("android") && framework === "kotlin")
    checks.push({
      state: local?.androidSdk ? "ok" : "queued",
      label: local?.androidSdk ? `Android SDK ${local.androidSdk}` : "Android SDK not found",
      source: local?.androidSdk ? "local" : "add a runner later",
    })
  if (framework === "exact" && !local?.exact)
    checks.push({ state: "queued", label: "exact CLI not found · builds need it", source: "github.com/expo/exact" })
  if (framework === "flutter" && !local?.flutter)
    checks.push({ state: "queued", label: "flutter not found · builds need it", source: "docs.flutter.dev/install" })
  if (!frameworkSupportsUpdates(framework))
    checks.push({
      state: "queued",
      label: `OTA updates are Expo only · ${frameworkLabels[framework].replace(/^Expo /, "")} ships via stores`,
      source: "roadmap",
    })
  return checks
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
  const framework = deck.project.framework ?? "expo"
  const expoChecks: Check[] = [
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
  ]
  const checks = framework === "expo" ? expoChecks : frameworkChecks(deck)
  const question =
    framework !== "expo"
      ? `Write a shipdeck.json for this ${frameworkLabels[framework].replace(/^Expo /, "")} app?`
      : count
        ? "Import profiles from eas.json?"
        : "Create shipdeck.json?"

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
          {checks.map((check) => (
            <box key={check.label} flexDirection="row" justifyContent="space-between" flexShrink={0}>
              {check.framework && framework !== "expo" ? (
                <box flexDirection="row">
                  <text fg={color.ok}>{"✓ "}</text>
                  <Framework fw={framework} />
                  <text fg={color.ok}>{` ${check.label}`}</text>
                </box>
              ) : check.state === "queued" && framework !== "expo" ? (
                <text fg={color.faint}>{`… ${check.label}`}</text>
              ) : (
                <Status state={check.state} label={check.label} />
              )}
              <text fg={check.state === "queued" && framework !== "expo" ? color.faint : color.muted}>
                {check.source}
              </text>
            </box>
          ))}
        </Pane>
        <Pane title="Next" focused>
          <text fg={color.ink} flexShrink={0}>
            {question}
          </text>
          {setupOptions(deck).map(({ id, label, hint }, index) => (
            <Option key={id} label={label} hint={hint} selected={index === selected} labelWidth={15} cursorGap={2} />
          ))}
          {error && (
            <text fg={error === frameworkOverrideHint ? color.muted : color.err} flexShrink={0}>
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
