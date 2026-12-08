import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import type { AscKey } from "../credentials/asc"
import { type SigningSpawn, signingSpawn, startCommand } from "../credentials/command"
import { redact } from "../credentials/jwt"
import type { Vault } from "../vault"

export const appStoreKeyScope = "app-store"
export type AppStoreKey = Pick<AscKey, "keyId" | "issuerId"> & { vaultEntry?: string }

interface AltoolResult {
  "product-errors"?: {
    message?: string
    userInfo?: { NSLocalizedDescription?: string; NSLocalizedFailureReason?: string }
  }[]
  errors?: { title?: string; detail?: string; message?: string }[]
  "delivery-uuid"?: string
  "delivery-id"?: string
  "success-message"?: string
}

function parseResult(output: string): AltoolResult | undefined {
  const start = output.indexOf("{")
  const end = output.lastIndexOf("}")
  if (start < 0 || end < start) return undefined
  try {
    return JSON.parse(output.slice(start, end + 1)) as AltoolResult
  } catch {
    return undefined
  }
}

async function readOutput(stream: ReadableStream<Uint8Array>, progress?: (line: string) => void): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let output = ""
  let partial = ""
  while (true) {
    const { done, value } = await reader.read()
    // Retain the tail for the final JSON without buffering an hour of output.
    const decoded = decoder.decode(value, { stream: !done })
    output = (output + decoded).slice(-1024 * 1024)
    const lines = (partial + decoded).split(/[\r\n]/)
    partial = lines.pop() ?? ""
    for (const line of lines) if (line.trim()) progress?.(line)
    if (done) break
  }
  if (partial.trim()) progress?.(partial)
  return output
}

/** altool searches API_PRIVATE_KEYS_DIR for AuthKey_<id>.p8 on Xcode 26. */
export async function uploadToAppStore({
  ipa,
  key,
  vault,
  onProgress,
  spawn = signingSpawn,
}: {
  ipa: string
  key: AppStoreKey
  vault: Vault
  onProgress?: (line: string) => void
  spawn?: SigningSpawn
}): Promise<{ deliveryId?: string; message?: string }> {
  if (!/^[a-z\d]+$/i.test(key.keyId) || !/^[a-z\d-]+$/i.test(key.issuerId)) {
    throw new Error("Invalid App Store Connect key ID or issuer ID.")
  }
  const filename = `AuthKey_${key.keyId}.p8`
  const p8 = await vault.getText(appStoreKeyScope, key.vaultEntry ?? filename)
  const dir = mkdtempSync(join(tmpdir(), "shipdeck-altool-"))
  try {
    writeFileSync(join(dir, filename), p8, { mode: 0o600, flag: "wx" })
    const child = startCommand(
      spawn,
      "Xcode altool",
      [
        "xcrun",
        "altool",
        "--upload-app",
        "-f",
        resolve(ipa),
        "-t",
        "ios",
        "--api-key",
        key.keyId,
        "--api-issuer",
        key.issuerId,
        "--output-format",
        "json",
        "--show-progress",
      ],
      { timeout: 60 * 60_000, cwd: dir, env: { ...process.env, API_PRIVATE_KEYS_DIR: dir } },
    )
    const safe = (value: string) =>
      redact(value, p8, p8.replace(/-----[^\n]+-----|\s/g, "")).replace(
        /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
        "[redacted]",
      )
    const progress =
      onProgress &&
      ((line: string) => {
        try {
          onProgress(safe(line))
        } catch {
          // A progress display failure must not interrupt delivery or child cleanup.
        }
      })
    const result = await Promise.allSettled([
      child.exited,
      readOutput(child.stdout, progress),
      readOutput(child.stderr, progress),
    ])
    const [exit, stdout, stderr] = result
    if (exit.status !== "fulfilled" || stdout.status !== "fulfilled" || stderr.status !== "fulfilled") {
      throw new Error("Xcode altool could not complete the upload.")
    }
    const payload = parseResult(stdout.value) ?? parseResult(stderr.value)
    const messages = [
      ...(payload?.["product-errors"] ?? []).map(
        (error) => error.userInfo?.NSLocalizedFailureReason ?? error.userInfo?.NSLocalizedDescription ?? error.message,
      ),
      ...(payload?.errors ?? []).map((error) => error.detail ?? error.title ?? error.message),
    ]
    if (exit.value !== 0 || messages.length) {
      const detail = messages
        .filter((message): message is string => typeof message === "string")
        .map(safe)
        .join("\n")
      throw new Error(detail || `Xcode altool upload failed (exit ${exit.value}).`)
    }
    if (!payload) throw new Error("Xcode altool returned no JSON upload result.")
    const deliveryId = payload["delivery-uuid"] ?? payload["delivery-id"]
    const message = payload["success-message"]
    return {
      ...(typeof deliveryId === "string" ? { deliveryId: safe(deliveryId) } : {}),
      ...(typeof message === "string" ? { message: safe(message) } : {}),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
