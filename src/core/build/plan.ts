import { join } from "node:path"
import type { resolveProfile, ShipdeckConfig } from "../config"
import { frameworkLabels, frameworkPlatforms, type Os, type Project } from "../model"
import { planExact } from "./plan/exact"
import { planExpo } from "./plan/expo"
import { planFlutter } from "./plan/flutter"
import { planKotlin } from "./plan/kotlin"
import { planSwift } from "./plan/swift"

export interface BuildPlanOptions {
  root: string
  project: Project
  profileName: string
  profile: ReturnType<typeof resolveProfile>
  os: Os
  buildId?: number
  cache?: ShipdeckConfig["cache"]
}

export interface PlannedStep {
  name: string
  cwd: string
  argv: string[]
  env?: Record<string, string | undefined>
  timeoutMs: number
  artifactGlob?: string
  cacheKind?: "gradle" | "pods" | "derived"
}

export function buildDirectory(root: string, os: Os, id: number | string): string {
  return join(root, ".shipdeck", "build", `${os}-${id}`)
}

const planners = { expo: planExpo, exact: planExact, flutter: planFlutter, swift: planSwift, kotlin: planKotlin }

/** Keep stored projects on the original Expo planner when their framework is absent. */
export function planBuild(options: BuildPlanOptions): PlannedStep[] {
  const framework = options.project.framework ?? "expo"
  if (!frameworkPlatforms[framework].includes(options.os)) {
    throw new Error(
      `${frameworkLabels[framework]} does not support ${options.os === "ios" ? "iOS" : "Android"} builds.`,
    )
  }
  return planners[framework](options)
}
