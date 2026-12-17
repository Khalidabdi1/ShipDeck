import type { Actor, Build, Submission } from "../model"
import type { Store } from "../store"
import { uploadToAppStore } from "./appstore"
import { uploadToPlay } from "./play"

export function submissionTarget(build: Build): Submission["store"] {
  return build.os === "ios" ? "app-store" : "play"
}

export function canSubmitBuild(build: Build, target = submissionTarget(build)): boolean {
  return (
    build.state === "ok" &&
    submissionTarget(build) === target &&
    (target === "app-store" ? /\.ipa$/i : /\.(aab|apk)$/i).test(build.artifact ?? "")
  )
}

type AppStoreOptions = Omit<Parameters<typeof uploadToAppStore>[0], "ipa">
type PlayOptions = Omit<Parameters<typeof uploadToPlay>[0], "artifact" | "track">

type SubmitOptions = {
  store: Pick<Store, "insertSubmission" | "updateSubmission">
  build: Build
  approvedBy: Actor
  track: string
} & (
  | ({
      target: "app-store"
      rollout?: never
      notes?: string
      publishNotes?: (notes: string, uploadedAfter: number) => Promise<void>
    } & AppStoreOptions)
  | ({ target: "play" } & PlayOptions)
)

/** Callers pass the human actor who approved the upload, even for agent-started builds. */
export async function submitBuild(options: SubmitOptions): Promise<Submission> {
  const { approvedBy, build, store, target, track } = options
  if (approvedBy?.kind !== "human") throw new Error("Store submission requires human approval.")
  const artifact = build.artifact
  if (build.state !== "ok" || !artifact) throw new Error("A successful build with an artifact is required.")
  if (build.os !== (target === "app-store" ? "ios" : "android")) {
    throw new Error("The build platform does not match the submission target.")
  }

  const createdAt = Date.now()
  const submission = store.insertSubmission({
    buildId: build.id,
    store: target,
    track,
    rolloutPercent: options.rollout,
    state: "running",
    label: "uploading",
    createdAt,
    by: approvedBy,
  })
  let detail: string
  try {
    if (options.target === "app-store") {
      await uploadToAppStore({
        ...options,
        ipa: artifact,
        xcodeVersion: build.xcodeVersion ?? options.xcodeVersion,
        onUploadId(id) {
          store.updateSubmission(submission.id, { uploadId: id })
          options.onUploadId?.(id)
        },
      })
      detail = "Uploaded to App Store Connect for processing."
    } else {
      const { versionCode } = await uploadToPlay({ ...options, artifact })
      detail = `Uploaded version code ${versionCode} to Google Play.`
    }
  } catch (error) {
    // Keep provider diagnostics and credentials out of persistent submission records.
    store.updateSubmission(submission.id, { state: "failed", label: "upload failed", detail: "Store upload failed." })
    throw error
  }
  if (options.target === "app-store" && options.wait !== false && options.notes && options.publishNotes) {
    store.updateSubmission(submission.id, { label: "setting notes", detail })
    try {
      // Apple identifies the build after accepting its binary, so metadata is a separate operation.
      await options.publishNotes(options.notes, createdAt - 60_000)
      detail = "Uploaded to App Store Connect with TestFlight release notes."
    } catch {
      store.updateSubmission(submission.id, {
        state: "ok",
        label: "uploaded",
        detail: "Uploaded to App Store Connect. TestFlight release notes could not be set.",
      })
      throw new Error("The build was uploaded to App Store Connect, but its TestFlight release notes could not be set.")
    }
  }
  const updated = store.updateSubmission(submission.id, { state: "ok", label: "uploaded", detail })
  if (!updated) throw new Error("The upload completed but its submission record could not be updated.")
  return updated
}
