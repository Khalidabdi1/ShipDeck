import { stringWidth } from "bun"
import type { Build, Framework } from "../core/model"
import { layout } from "./theme"

const graphemes = new Intl.Segmenter()

/** Keep the start of a label and reserve the last cell for a Doop ellipsis. */
export function ellipsize(text: string, width: number): string {
  if (width < 1) return ""
  if (stringWidth(text) <= width) return text
  let visible = ""
  let remaining = width - 1
  for (const { segment } of graphemes.segment(text)) {
    remaining -= stringWidth(segment)
    if (remaining < 0) break
    visible += segment
  }
  return `${visible}…`
}

/** Relative age the way the Doop frames write it: 4m, 1h, 2d. */
export function age(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

export { duration } from "../core/duration"

export const versionLabel = (b: Pick<Build, "version" | "buildNumber">) => `${b.version} (${b.buildNumber})`

/**
 * Doop frame 24: a running build of a CLI-driven framework names its tool ("exact build 48%");
 * Expo and native builds keep "building 62%" (frame 01).
 */
const runningVerb: Partial<Record<Framework, string>> = { exact: "exact build", flutter: "flutter build" }

export function buildStatusLabel(b: Build, short = false, framework: Framework = "expo"): string {
  switch (b.state) {
    case "running": {
      const verb = runningVerb[framework] ?? "building"
      if (b.progress === undefined) return verb
      return short ? `${b.progress}%` : `${verb} ${b.progress}%`
    }
    case "ok":
      return "finished"
    case "failed":
      return b.triage?.summary ?? "failed"
    case "canceled":
      return "canceled"
    case "queued":
      return "queued"
  }
}

/** Width available inside a pane in the main column, for a terminal `cols` wide. */
export function paneInnerWidth(cols: number): number {
  return cols - 8 - layout.sidebar - layout.gutter - 2 - 4
}

/** The SDK part of the project line (Doop frames 01 and 24). */
export function frameworkSdkLabel(project: { framework?: Framework; sdk: string }): string {
  switch (project.framework ?? "expo") {
    case "expo":
      return `Expo SDK ${project.sdk}`
    case "exact":
      return "Expo Exact preview"
    case "flutter":
      return project.sdk ? `Flutter ${project.sdk}` : "Flutter"
    case "swift":
      return "Swift · Xcode project"
    case "kotlin":
      return "Kotlin · Gradle project"
  }
}
