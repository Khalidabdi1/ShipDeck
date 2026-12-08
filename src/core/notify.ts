import { existsSync } from "node:fs"
import { z } from "zod"
import type { ShipdeckConfig } from "./config"
import { vaultDir } from "./paths"
import { openVault, type Vault } from "./vault"

export type NotifyTarget = Extract<ShipdeckConfig["notify"], unknown[]>[number]
export type NotifyEvent = NonNullable<NotifyTarget["events"]>[number]

/** Map older webhook settings onto the events emitted by current commands. */
export function notifyTargets(config: ShipdeckConfig["notify"]): NotifyTarget[] {
  if (Array.isArray(config)) return config
  if (!config?.webhook) return []
  return [
    {
      url: config.webhook,
      events: config.events?.map((event) =>
        event === "build.finished" ? "build.ok" : event === "submit.finished" ? "submit.done" : event,
      ),
    },
  ]
}

export interface NotifyPayload {
  id?: number | string
  buildId?: number
  os?: "ios" | "android"
  profile?: string
  version?: string
  buildNumber?: number
  runner?: string
  durationMs?: number
  createdAt?: number
  finishedAt?: number
  channel?: string
  runtimeVersion?: string
  store?: "app-store" | "play"
  track?: string
}

export type NotifyResult =
  | { index: number; ok: true; status?: number; skipped?: true }
  | { index: number; ok: false; status?: number; error: string }

type WebhookFetch = (url: string, init: RequestInit) => Promise<Response>

const label = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.+@ -]{0,127}$/)
  .optional()
  .catch(undefined)
const number = z.number().nonnegative().optional().catch(undefined)
const id = z.union([z.number().nonnegative(), label]).optional().catch(undefined)

// Only public release metadata belongs in a notification. Never serialize a build or update record directly.
const buildFields = z.object({
  id,
  os: z.enum(["ios", "android"]).optional().catch(undefined),
  profile: label,
  version: label,
  buildNumber: number,
  runner: label,
  durationMs: number,
  createdAt: number,
  finishedAt: number,
})
const updateFields = z.object({ id, channel: label, runtimeVersion: label })
const submitFields = z.object({
  id,
  buildId: number,
  store: z.enum(["app-store", "play"]).optional().catch(undefined),
  track: label,
})

function summarize(event: NotifyEvent, payload: NotifyPayload) {
  if (event === "update.published") {
    const update = updateFields.parse(payload)
    const target = update.channel ? ` to ${update.channel}` : ""
    const runtime = update.runtimeVersion ? ` (runtime ${update.runtimeVersion})` : ""
    return { text: `✓ Update published${target}${runtime}`, data: update }
  }
  if (event === "submit.done") {
    const submission = submitFields.parse(payload)
    const build = submission.buildId === undefined ? "" : ` for build #${submission.buildId}`
    const store =
      submission.store === "app-store" ? " on App Store" : submission.store === "play" ? " on Google Play" : ""
    return { text: `✓ Submission${build} finished${store}`, data: submission }
  }

  const { createdAt, finishedAt, ...build } = buildFields.parse(payload)
  const durationMs =
    build.durationMs ??
    (createdAt !== undefined && finishedAt !== undefined && finishedAt >= createdAt
      ? finishedAt - createdAt
      : undefined)
  const seconds = durationMs === undefined ? undefined : Math.floor(durationMs / 1000)
  const duration =
    seconds === undefined ? "" : seconds < 60 ? ` in ${seconds}s` : ` in ${Math.floor(seconds / 60)}m ${seconds % 60}s`
  const success = event === "build.ok"
  const text = [
    success ? "✓ Build" : "✗ Build",
    build.id === undefined ? undefined : `#${build.id}`,
    build.os === "ios" ? "iOS" : build.os === "android" ? "Android" : undefined,
    build.profile,
    build.version,
    build.buildNumber === undefined ? undefined : `(${build.buildNumber})`,
    `${success ? "finished" : "failed"}${duration}${build.runner ? ` on ${build.runner}` : ""}`,
  ]
    .filter(Boolean)
    .join(" ")
  return { text, data: { ...build, durationMs } }
}

/** Deliver independently so a failed webhook cannot fail a build or reveal its URL in an error. */
export async function notify(
  event: NotifyEvent,
  payload: NotifyPayload,
  targets: readonly NotifyTarget[],
  fetchImpl: WebhookFetch = fetch,
  vault?: Pick<Vault, "getText">,
): Promise<NotifyResult[]> {
  let machineVault: Promise<Vault> | undefined
  async function resolveUrl(url: string): Promise<string | undefined> {
    if (!url.startsWith("vault:")) return url
    const name = url.slice("vault:".length)
    if (vault) return vault.getText("notify", name)
    const dir = vaultDir()
    if (!existsSync(dir)) return undefined
    machineVault ??= openVault(dir)
    return (await machineVault).getText("notify", name)
  }

  return Promise.all(
    targets.map(async (target, index): Promise<NotifyResult> => {
      try {
        if (target.events && !target.events.includes(event)) return { index, ok: true, skipped: true }
        const url = await resolveUrl(target.url)
        if (!url || !/^https?:\/\//i.test(url))
          return { index, ok: false, error: "Webhook URL is unavailable or invalid." }
        const { text, data } = summarize(event, payload)
        const body =
          target.kind === "slack"
            ? { text }
            : target.kind === "discord"
              ? { content: text, allowed_mentions: { parse: [] } }
              : { event, text, payload: data }
        const response = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        })
        return response.ok
          ? { index, ok: true, status: response.status }
          : { index, ok: false, status: response.status, error: "Webhook returned an HTTP error." }
      } catch {
        return { index, ok: false, error: "Webhook delivery failed." }
      }
    }),
  )
}
