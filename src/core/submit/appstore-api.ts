import { basename } from "node:path"
import { z } from "zod"
import { type AscClient, AscError, AscRequestError, type AscUploadOperation, type StoreFetch } from "../credentials/asc"
import type { IpaMetadata } from "./ipa"

const retryStatuses = [408, 429, 500, 502, 503, 504]
export const maxUploadWaitMs = 30 * 60_000

/** Only a rejection of the initial build upload request can permit an altool fallback. */
export class BuildUploadsUnavailable extends Error {
  constructor(readonly response: AscError) {
    super(response.message)
  }
}

const operationsSchema = z.array(
  z.object({
    method: z.string().regex(/^[A-Z]+$/),
    url: z.url({ protocol: /^https$/ }),
    offset: z.int().nonnegative(),
    length: z.int().positive(),
    requestHeaders: z.array(z.object({ name: z.string(), value: z.string() })),
  }),
)

function partsFor(operations: AscUploadOperation[], size: number) {
  const parsed = operationsSchema.safeParse(operations)
  if (!parsed.success) throw new Error("App Store Connect returned invalid IPA upload operations.")
  const parts = parsed.data.sort((a, b) => a.offset - b.offset)
  let end = 0
  for (const part of parts) {
    const url = new URL(part.url)
    if (part.offset !== end || part.length > size - end || url.username || url.password) {
      throw new Error("App Store Connect returned invalid IPA upload operations.")
    }
    end += part.length
  }
  if (end !== size) throw new Error("App Store Connect upload operations do not cover the IPA.")
  return parts
}

type Sleep = (ms: number) => Promise<unknown>
type Progress = (bytes: number, total: number) => void

async function putPart(file: Bun.BunFile, part: AscUploadOperation, request: StoreFetch, sleep: Sleep) {
  let headers: Headers
  try {
    headers = new Headers(part.requestHeaders.map(({ name, value }) => [name, value]))
  } catch {
    throw new Error("App Store Connect returned invalid IPA upload headers.")
  }
  headers.delete("Authorization")
  const body = file.slice(part.offset, part.offset + part.length)

  async function sendPart() {
    // Fetch errors can contain the signed URL. Only expose the HTTP status, when available.
    try {
      return await request(part.url, {
        method: part.method,
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(10 * 60_000),
      })
    } catch {
      return undefined
    }
  }

  for (let retry = 0; ; retry++) {
    const response = await sendPart()
    await response?.body?.cancel().catch(() => {})
    if (response?.ok) return
    if (retry === 4 || (response && !retryStatuses.includes(response.status))) {
      throw new Error(response ? `IPA part upload failed (HTTP ${response.status}).` : "IPA part upload failed.")
    }
    await sleep(1000 * 2 ** retry)
  }
}

function ambiguous(error: unknown) {
  return (
    error instanceof AscRequestError || (error instanceof AscError && (error.status === 408 || error.status >= 500))
  )
}

async function uploadParts(
  file: Bun.BunFile,
  operations: AscUploadOperation[],
  request: StoreFetch,
  sleep: Sleep,
  onProgress?: Progress,
) {
  const parts = partsFor(operations, file.size)
  const queue = parts.values()
  let bytes = 0
  let failed = false
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(4, parts.length) }, async () => {
      try {
        for (const part of queue) {
          if (failed) return
          await putPart(file, part, request, sleep)
          bytes += part.length
          onProgress?.(bytes, file.size)
        }
      } catch (error) {
        failed = true
        throw error
      }
    }),
  )
  for (const worker of workers) if (worker.status === "rejected") throw worker.reason
}

export async function uploadViaApi({
  asc,
  ipa,
  metadata,
  request,
  sleep = Bun.sleep,
  wait = true,
  waitTimeoutMs = maxUploadWaitMs,
  onProgress,
  onWarning,
  onUploadId,
}: {
  asc: AscClient
  ipa: string
  metadata: IpaMetadata
  request: StoreFetch
  sleep?: Sleep
  wait?: boolean
  waitTimeoutMs?: number
  onProgress?: Progress
  onWarning: (message: string) => void
  onUploadId?: (id: string) => void
}): Promise<string> {
  if (wait && (!Number.isInteger(waitTimeoutMs) || waitTimeoutMs <= 0 || waitTimeoutMs > maxUploadWaitMs)) {
    throw new Error("The App Store Connect wait timeout must be between 1 ms and 30 minutes.")
  }
  const file = Bun.file(ipa)
  if (!file.size) throw new Error("The IPA is missing or empty.")
  const { bundleId, version, buildNumber } = metadata
  const appId = await asc.resolveUploadApp(bundleId)
  const upload = await asc.createBuildUpload(appId, version, buildNumber).catch((error: unknown) => {
    if (error instanceof AscError && [403, 404, 405].includes(error.status)) throw new BuildUploadsUnavailable(error)
    throw error
  })
  const uploadId = upload?.id
  if (typeof uploadId !== "string" || !/^[\w-]+$/.test(uploadId)) {
    throw new Error("App Store Connect returned an invalid build upload ID.")
  }
  onUploadId?.(uploadId)

  const uploadFile = await asc.createBuildUploadFile(uploadId, basename(ipa), file.size)
  if (typeof uploadFile?.id !== "string" || !/^[\w-]+$/.test(uploadFile.id)) {
    throw new Error("App Store Connect returned an invalid IPA upload file ID.")
  }
  await uploadParts(file, uploadFile.attributes?.uploadOperations, request, sleep, onProgress)

  const checksum = new Bun.CryptoHasher("md5")
  for await (const chunk of file.stream()) checksum.update(chunk)

  const warnings = new Set<string>()
  function checkState({ state, errors, warnings: notices }: Awaited<ReturnType<AscClient["getBuildUploadState"]>>) {
    for (const notice of Array.isArray(notices) ? notices : []) {
      if (typeof notice?.description !== "string") continue
      const message = asc.safeDiagnostic(notice.description)
      if (!warnings.has(message)) {
        warnings.add(message)
        onWarning(message)
      }
    }
    if (state === "FAILED") {
      const descriptions = (Array.isArray(errors) ? errors : [])
        .map((error) => error?.description)
        .filter((value) => typeof value === "string")
      const detail = descriptions.map(asc.safeDiagnostic).join("\n")
      throw new Error(`App Store Connect build upload ${uploadId} failed.${detail ? `\n${detail}` : ""}`)
    }
    return state
  }

  let state: string | undefined
  try {
    await asc.commitBuildUploadFile(uploadFile.id, checksum.digest("hex"))
  } catch (error) {
    if (!ambiguous(error)) throw error
    const current = await asc.getBuildUploadState(uploadId, AbortSignal.timeout(60_000)).catch(() => undefined)
    if (current) state = checkState(current)
    if (state !== "COMPLETE" && state !== "PROCESSING") throw error
  }
  if (!wait || state === "COMPLETE") return uploadId

  const deadline = Date.now() + waitTimeoutMs
  const signal = AbortSignal.timeout(waitTimeoutMs)
  let delay = state === undefined ? 0 : 10_000
  while (!signal.aborted && Date.now() < deadline) {
    if (delay) await sleep(Math.min(delay, Math.max(0, deadline - Date.now())))
    if (Date.now() >= deadline || signal.aborted) break
    delay = 10_000
    const current = await asc.getBuildUploadState(uploadId, signal).catch((error: unknown) => {
      if (!signal.aborted && !ambiguous(error) && !(error instanceof AscError && error.status === 429)) throw error
    })
    if (current && checkState(current) === "COMPLETE") return uploadId
  }
  throw new Error(`Timed out waiting for App Store Connect build upload ${uploadId} to finish processing.`)
}
