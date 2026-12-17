import type { Framework, Runner } from "../model"
import { xcodeRequirement } from "./xcode"

export interface FrameworkCheck {
  framework: Framework
  /** This runner can build the framework for at least one platform */
  ok: boolean
  /** What was found, or what is missing */
  label: string
  /** A hint after the label: where to get a missing tool, or an upcoming Xcode rule */
  note?: string
  /** The note is a warning (warn colour), not a hint */
  warn?: boolean
}

/** Doop frame 26, lower pane: one row per framework, in this order. */
export const toolchainOrder: Framework[] = ["expo", "swift", "exact", "flutter", "kotlin"]
/** Doop frame 26, "Can build" column order. */
export const canBuildOrder: Framework[] = ["expo", "exact", "swift", "kotlin", "flutter"]

const installUrls: Partial<Record<Framework, string>> = {
  exact: "github.com/expo/exact",
  flutter: "docs.flutter.dev/install",
}

/** What one runner can build, from the versions its probe found. Nothing here runs a tool. */
export function frameworkChecks(r: Runner, now = new Date()): FrameworkCheck[] {
  const ios = Boolean(r.os === "macos" && r.xcode)
  const android = Boolean(r.jdk && r.androidSdk)
  const native = [ios && `Xcode ${r.xcode}`, android && `JDK ${r.jdk} · Android SDK ${r.androidSdk}`].filter(
    (part): part is string => Boolean(part),
  )
  const missingNative = [!r.jdk && "no JDK 17", !r.androidSdk && "no Android SDK"].filter(Boolean).join(" · ")
  const xcodeNote = (): Pick<FrameworkCheck, "note" | "warn"> => {
    if (!r.xcode) return {}
    const rule = xcodeRequirement(r.xcode, now)
    if (!rule.ok) return { note: `! ${rule.message}`, warn: true }
    // Doop frame 26 abbreviates the month to keep the row on one line.
    return rule.nextWarning ? { note: `! ${rule.nextWarning.replace(/\bApril\b/, "Apr")}`, warn: true } : {}
  }
  const checks: Record<Framework, FrameworkCheck> = {
    expo: r.node
      ? {
          framework: "expo",
          ok: ios || android,
          label: [
            `Node ${r.node}`,
            ios && `Xcode ${r.xcode}`,
            ios && r.cocoapods && `CocoaPods ${r.cocoapods}`,
            !ios && android && `JDK ${r.jdk} · Android SDK ${r.androidSdk}`,
          ]
            .filter(Boolean)
            .join(" · "),
          ...(!ios && !android && { label: `Node ${r.node} · no Xcode, no Android SDK` }),
        }
      : { framework: "expo", ok: false, label: "Node not found", note: "get it: nodejs.org" },
    swift:
      r.os !== "macos"
        ? { framework: "swift", ok: false, label: "needs macOS and Xcode" }
        : ios
          ? { framework: "swift", ok: true, label: `Xcode ${r.xcode}`, ...xcodeNote() }
          : { framework: "swift", ok: false, label: "Xcode not found", note: "get it: developer.apple.com/xcode" },
    exact: r.exact
      ? {
          framework: "exact",
          ok: ios || android,
          label: [`exact ${r.exact}`, ...native].join(" · "),
        }
      : { framework: "exact", ok: false, label: "exact not found", note: `get it: ${installUrls.exact}` },
    flutter: r.flutter
      ? {
          framework: "flutter",
          ok: ios || android,
          label: [`Flutter ${r.flutter}`, ...native].join(" · "),
        }
      : { framework: "flutter", ok: false, label: "flutter not found", note: `get it: ${installUrls.flutter}` },
    kotlin: android
      ? { framework: "kotlin", ok: true, label: `JDK ${r.jdk} · Android SDK ${r.androidSdk}` }
      : { framework: "kotlin", ok: false, label: missingNative, note: "project ./gradlew is used when present" },
  }
  return toolchainOrder.map((fw) => checks[fw])
}

/**
 * The "Can build" badges (Doop frame 26): every framework the runner can build, then, on a Mac
 * runner, the CLI-based frameworks it could build once their CLI is installed (shown muted).
 */
export function canBuild(r: Runner, now = new Date()): { framework: Framework; muted: boolean }[] {
  const checks = new Map(frameworkChecks(r, now).map((c) => [c.framework, c]))
  const ready = canBuildOrder.filter((fw) => checks.get(fw)?.ok)
  const couldBe =
    r.os === "macos" && r.xcode
      ? canBuildOrder.filter((fw) => (fw === "exact" || fw === "flutter") && !checks.get(fw)?.ok)
      : []
  return canBuildOrder
    .filter((fw) => ready.includes(fw) || couldBe.includes(fw))
    .sort((a, b) => Number(couldBe.includes(a)) - Number(couldBe.includes(b)))
    .map((framework) => ({ framework, muted: couldBe.includes(framework) }))
}
