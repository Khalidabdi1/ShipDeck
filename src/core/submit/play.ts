import { extname } from "node:path"
import type { StoreFetch } from "../credentials/asc"
import { redact, signJwt } from "../credentials/jwt"
import type { Vault } from "../vault"

export const playKeyScope = "play"
const oauthUrl = "https://oauth2.googleapis.com/token"
const publisher = "https://androidpublisher.googleapis.com"
const api = "/androidpublisher/v3"

interface ServiceAccount {
  client_email: string
  private_key: string
  private_key_id?: string
}

export interface PlayReleaseNote {
  language: string
  text: string
}

export function playToken(account: ServiceAccount): Promise<string> {
  const iat = Math.floor(Date.now() / 1000)
  return signJwt(
    "RS256",
    account.private_key,
    {
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/androidpublisher",
      aud: oauthUrl,
      iat,
      exp: iat + 3600,
    },
    account.private_key_id,
  )
}

async function send(request: StoreFetch, url: string, init: RequestInit, timeout = 60_000): Promise<Response> {
  try {
    return await request(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeout) })
  } catch {
    throw new Error("Google Play request failed.")
  }
}

async function json<T>(response: Response): Promise<T> {
  try {
    const payload = await response.json()
    if (!payload || typeof payload !== "object") throw new Error("Expected a JSON object.")
    return payload as T
  } catch {
    throw new Error("Google Play returned an invalid JSON response.")
  }
}

export async function uploadToPlay({
  artifact,
  packageName,
  track,
  rollout = 100,
  notes,
  serviceAccount = "service-account",
  vault,
  fetch: request = fetch,
}: {
  artifact: string
  packageName: string
  track: string
  rollout?: number
  notes?: string | PlayReleaseNote[]
  serviceAccount?: string
  vault: Vault
  fetch?: StoreFetch
}): Promise<{ editId: string; versionCode: number }> {
  const extension = extname(artifact).toLowerCase()
  if (extension !== ".aab" && extension !== ".apk") throw new Error("Google Play requires an .aab or .apk artifact.")
  if (!packageName || !track || !Number.isFinite(rollout) || rollout <= 0 || rollout > 100) {
    throw new Error("Google Play requires a package name, track and rollout percentage greater than 0 and at most 100.")
  }
  const file = Bun.file(artifact)
  if (!(await file.exists())) throw new Error("The Google Play artifact does not exist.")
  const rawAccount = await vault.getText(playKeyScope, serviceAccount)
  let account: ServiceAccount
  try {
    account = JSON.parse(rawAccount) as ServiceAccount
    if (typeof account?.client_email !== "string" || typeof account.private_key !== "string") {
      throw new Error("Missing Google service-account fields.")
    }
  } catch {
    throw new Error("The vault entry is not a valid Google service-account key.")
  }
  const assertion = await playToken(account)
  const oauth = await send(request, oauthUrl, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  })
  if (!oauth.ok) throw new Error(`Google Play authentication failed (HTTP ${oauth.status}).`)
  const { access_token: token } = await json<{ access_token?: string }>(oauth)
  if (typeof token !== "string" || !token) throw new Error("Google OAuth returned no access token.")

  async function call(path: string, method: string, body?: object, media = false): Promise<Response> {
    const response = await send(
      request,
      `${publisher}${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { "Content-Type": media ? "application/octet-stream" : "application/json" } : {}),
        },
        body: media ? file : body && JSON.stringify(body),
      },
      media ? 60 * 60_000 : undefined,
    )
    if (!response.ok) {
      const { error } = await json<{ error?: { message?: unknown } }>(response).catch(() => ({ error: undefined }))
      const detail =
        typeof error?.message === "string"
          ? redact(error.message, token ?? "", assertion, account.private_key, rawAccount)
          : ""
      throw new Error(detail || `Google Play returned HTTP ${response.status}.`)
    }
    return response
  }

  const edits = `${api}/applications/${encodeURIComponent(packageName)}/edits`
  const { id: editId } = await json<{ id?: string }>(await call(edits, "POST", {}))
  if (typeof editId !== "string" || !editId) throw new Error("Google Play returned no edit ID.")
  const edit = `${edits}/${encodeURIComponent(editId)}`
  try {
    const collection = extension === ".aab" ? "bundles" : "apks"
    const { versionCode } = await json<{ versionCode: number }>(
      await call(`/upload${edit}/${collection}?uploadType=media`, "POST", file, true),
    )
    if (!Number.isSafeInteger(versionCode) || versionCode <= 0)
      throw new Error("Google Play returned no valid version code.")
    await call(`${edit}/tracks/${encodeURIComponent(track)}`, "PUT", {
      track,
      releases: [
        {
          versionCodes: [String(versionCode)],
          ...(rollout < 100 ? { status: "inProgress", userFraction: rollout / 100 } : { status: "completed" }),
          ...(notes ? { releaseNotes: typeof notes === "string" ? [{ language: "en-US", text: notes }] : notes } : {}),
        },
      ],
    })
    await call(`${edit}:commit`, "POST")
    return { editId, versionCode }
  } catch (error) {
    // A failed commit may already have invalidated the edit. Preserve the original error.
    await call(edit, "DELETE").catch(() => {})
    throw error
  }
}
