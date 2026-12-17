import { join } from "node:path"
import type { BuildPlanOptions, PlannedStep } from "../plan"

export function planExact({ root, os, profile }: BuildPlanOptions): PlannedStep[] {
  const env = { ...process.env, ...profile.env, CI: "1" }
  const exact = Bun.which("exact", { PATH: profile.env?.PATH ?? process.env.PATH, cwd: root }) ?? "exact"
  return [
    {
      name: "Exact",
      cwd: root,
      argv: [exact, "build", os, "--profile", profile.exact?.profile ?? "app-drop"],
      env,
      timeoutMs: 90 * 60_000,
      artifactGlob: join(root, ".exact", "build", os, os === "android" ? "*.{apk,aab}" : "*.{ipa,app}"),
    },
  ]
}
