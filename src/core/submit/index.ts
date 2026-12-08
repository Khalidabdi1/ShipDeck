import type { Actor, Build, Submission } from "../model"
import type { Store } from "../store"
import { uploadToAppStore } from "./appstore"
import { uploadToPlay } from "./play"

type AppStoreOptions = Omit<Parameters<typeof uploadToAppStore>[0], "ipa">
type PlayOptions = Omit<Parameters<typeof uploadToPlay>[0], "artifact" | "track">

type SubmitOptions = {
  store: Pick<Store, "insertSubmission" | "updateSubmission">
  build: Build
  approvedBy: Actor
  track: string
} & (({ target: "app-store"; rollout?: never; notes?: string } & AppStoreOptions) | ({ target: "play" } & PlayOptions))

/** Callers pass the human actor who approved the upload, even for agent-started builds. */
export async function submitBuild(options: SubmitOptions): Promise<Submission> {
  const { approvedBy, build, store, target, track } = options
  if (approvedBy?.kind !== "human") throw new Error("Store submission requires human approval.")
  const artifact = build.artifact
  if (build.state !== "ok" || !artifact) throw new Error("A successful build with an artifact is required.")
  if (build.os !== (target === "app-store" ? "ios" : "android")) {
    throw new Error("The build platform does not match the submission target.")
  }

  const submission = store.insertSubmission({
    buildId: build.id,
    store: target,
    track,
    rolloutPercent: options.rollout,
    state: "running",
    label: `${build.version} (${build.buildNumber})`,
    createdAt: Date.now(),
    by: approvedBy,
  })
  let detail: string
  try {
    if (options.target === "app-store") {
      await uploadToAppStore({ ...options, ipa: artifact })
      detail = "Uploaded to App Store Connect for processing."
    } else {
      const { versionCode } = await uploadToPlay({ ...options, artifact })
      detail = `Uploaded version code ${versionCode} to Google Play.`
    }
  } catch (error) {
    // Keep provider diagnostics and credentials out of persistent submission records.
    store.updateSubmission(submission.id, { state: "failed", detail: "Store upload failed." })
    throw error
  }
  const updated = store.updateSubmission(submission.id, { state: "ok", detail })
  if (!updated) throw new Error("The upload completed but its submission record could not be updated.")
  return updated
}
