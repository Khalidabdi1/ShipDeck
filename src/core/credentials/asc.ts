import { redact, signJwt } from "./jwt"

export interface AscKey {
  keyId: string
  issuerId: string
  p8: string
}

export type StoreFetch = (url: string, init?: RequestInit) => Promise<Response>
export type CertificateType = "DISTRIBUTION" | "DEVELOPMENT"
export type ProfileType = "IOS_APP_STORE" | "IOS_APP_ADHOC" | "IOS_APP_DEVELOPMENT"

interface Resource<T extends string, A> {
  type: T
  id: string
  attributes: A
}

export type AscCertificate = Resource<
  "certificates",
  { name?: string; displayName?: string; certificateContent?: string; expirationDate?: string; certificateType: string }
>
export type AscBundleId = Resource<
  "bundleIds",
  { name: string; identifier: string; platform: "IOS" | "MAC_OS" | "UNIVERSAL" }
>
export type AscDevice = Resource<"devices", { name: string; udid: string; platform: "IOS"; status?: string }>
export type AscProfile = Resource<
  "profiles",
  {
    name: string
    profileType: string
    profileContent?: string
    expirationDate?: string
    uuid?: string
    profileState?: string
  }
> & {
  relationships?: {
    bundleId?: { data?: { id: string } }
    certificates?: { data?: { id: string }[] }
  }
}

export interface AscUploadOperation {
  method: string
  url: string
  offset: number
  length: number
  requestHeaders: { name: string; value: string }[]
  expiration?: string
}

interface AscUploadState {
  state: string
  errors?: { description: string }[]
  warnings?: { description: string }[]
}

export function ascToken({ keyId, issuerId, p8 }: AscKey): Promise<string> {
  const iat = Math.floor(Date.now() / 1000)
  return signJwt("ES256", p8, { iss: issuerId, iat, exp: iat + 20 * 60, aud: "appstoreconnect-v1" }, keyId)
}

const origin = "https://api.appstoreconnect.apple.com"

export class AscError extends Error {
  constructor(
    readonly status: number,
    readonly errors: { title?: string; detail?: string }[],
  ) {
    super(
      errors
        .map(({ title, detail }) => [title, detail].filter(Boolean).join(": "))
        .filter(Boolean)
        .join("; ") || `App Store Connect returned HTTP ${status}.`,
    )
    this.name = "AscError"
  }
}

export class AscRequestError extends Error {
  constructor() {
    super("App Store Connect request failed.")
  }
}

function retryDelay(value: string | null): number {
  if (!value) return 1000
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, delay) : 1000
}

const relation = (type: string, id: string) => ({ type, id })
const resourcePath = (type: string, id: string) => `/v1/${type}/${encodeURIComponent(id)}`

async function readData<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as { data?: T } | null
  if (payload?.data == null) throw new Error("App Store Connect returned an invalid response.")
  return payload.data
}

export function ascClient({
  key,
  fetch: request = fetch,
  sleep = Bun.sleep,
}: {
  key: AscKey
  fetch?: StoreFetch
  sleep?: (ms: number) => Promise<unknown>
}) {
  let cached: { expires: number; token: Promise<string> } | undefined
  function token() {
    if (!cached || Date.now() >= cached.expires) {
      cached = { expires: Date.now() + 19 * 60_000, token: ascToken(key) }
    }
    return cached.token
  }

  function safeDiagnostic(value: string) {
    return redact(value, key.p8, key.p8.replace(/-----[^\n]+-----|\s/g, ""))
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted]")
      .replace(/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/g, "$1?[redacted]")
  }

  async function send(path: string, method = "GET", body?: object, deadline?: AbortSignal): Promise<Response> {
    const url = new URL(path, origin)
    if (url.origin !== origin || url.username || url.password) throw new Error("Invalid App Store Connect URL.")
    let bearer = await token()
    const call = async () => {
      try {
        return await request(url.href, {
          method,
          headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
          body: body && JSON.stringify(body),
          redirect: "error",
          signal: deadline ? AbortSignal.any([deadline, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
        })
      } catch {
        throw new AscRequestError()
      }
    }
    let response = await call()
    if (response.status === 429 && !deadline) {
      await response.body?.cancel()
      await sleep(retryDelay(response.headers.get("Retry-After")))
      bearer = await token()
      response = await call()
    }
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        errors?: { title?: unknown; detail?: unknown }[]
      } | null
      const safe = (value: unknown) => (typeof value === "string" ? safeDiagnostic(redact(value, bearer)) : undefined)
      const errors = Array.isArray(payload?.errors)
        ? payload.errors.map((error) => ({ title: safe(error?.title), detail: safe(error?.detail) }))
        : []
      throw new AscError(response.status, errors)
    }
    return response
  }

  async function list<T>(type: string, filters: Record<string, string> = {}): Promise<T[]> {
    let path: string | undefined = `/v1/${type}?${new URLSearchParams({ limit: "200", ...filters })}`
    const items: T[] = []
    const visited = new Set<string>()
    while (path) {
      if (visited.has(path)) throw new Error("App Store Connect returned a repeated pagination link.")
      visited.add(path)
      const page = (await (await send(path)).json()) as { data: T[]; links?: { next?: string } }
      items.push(...page.data)
      path = page.links?.next
    }
    return items
  }

  async function create<T>(type: string, attributes: object, relationships?: object): Promise<T> {
    const response = await send(`/v1/${type}`, "POST", { data: { type, attributes, relationships } })
    return readData<T>(response)
  }

  async function setTestFlightNotes({
    appId,
    bundleId,
    version,
    buildNumber,
    notes,
    uploadedAfter,
  }: {
    appId?: string
    bundleId?: string
    version: string
    buildNumber: string | number
    notes: string
    uploadedAfter: number
  }): Promise<void> {
    const app =
      appId ??
      (bundleId &&
        (await list<Resource<"apps", { bundleId: string }>>("apps", { "filter[bundleId]": bundleId })).find(
          ({ attributes }) => attributes.bundleId === bundleId,
        )?.id)
    if (!app) throw new Error("The App Store Connect app could not be found for release notes.")
    type UploadedBuild = Resource<"builds", { uploadedDate: string }> & {
      relationships?: { preReleaseVersion?: { data?: { id: string } } }
    }
    const query = new URLSearchParams({
      "filter[app]": app,
      "filter[version]": String(buildNumber),
      include: "preReleaseVersion",
    })
    const deadline = Date.now() + 15 * 60_000
    do {
      const result = (await (await send(`/v1/builds?${query}`)).json()) as {
        data: UploadedBuild[]
        included?: Resource<"preReleaseVersions", { version: string; platform: string }>[]
      }
      const versions = new Set(
        result.included
          ?.filter(({ attributes }) => attributes.version === version && attributes.platform === "IOS")
          .map(({ id }) => id),
      )
      const build = result.data.find(
        ({ attributes, relationships }) =>
          Date.parse(attributes.uploadedDate) >= uploadedAfter &&
          versions.has(relationships?.preReleaseVersion?.data?.id ?? ""),
      )
      if (build) {
        const localizations = await list<Resource<"betaBuildLocalizations", { locale: string }>>(
          `builds/${encodeURIComponent(build.id)}/betaBuildLocalizations`,
        )
        const existing = localizations.find(({ attributes }) => attributes.locale === "en-US")
        const attributes = { whatsNew: notes }
        if (existing) {
          const response = await send(resourcePath(existing.type, existing.id), "PATCH", {
            data: { id: existing.id, type: existing.type, attributes },
          })
          await response.body?.cancel()
        } else {
          await create(
            "betaBuildLocalizations",
            { ...attributes, locale: "en-US" },
            {
              build: { data: relation("builds", build.id) },
            },
          )
        }
        return
      }
      await sleep(15_000)
    } while (Date.now() < deadline)
    throw new Error("App Store Connect has not made the build available for release notes yet.")
  }

  return {
    async resolveUploadApp(bundleId: string): Promise<string> {
      const query = new URLSearchParams({ "filter[bundleId]": bundleId, limit: "2" })
      const data = await readData<{ id: string }[]>(await send(`/v1/apps?${query}`))
      if (!Array.isArray(data)) throw new Error("App Store Connect returned an invalid app list.")
      if (data.length === 0) throw new Error(`No App Store Connect app matches bundle ID ${bundleId}.`)
      if (data.length !== 1) throw new Error(`Multiple App Store Connect apps match bundle ID ${bundleId}.`)
      const id = data[0]?.id
      if (typeof id !== "string" || !id) throw new Error("App Store Connect returned an app without an ID.")
      return id
    },
    createBuildUpload: (appId: string, version: string, buildNumber: string) =>
      create<{ id: string }>(
        "buildUploads",
        { cfBundleShortVersionString: version, cfBundleVersion: buildNumber, platform: "IOS" },
        { app: { data: relation("apps", appId) } },
      ),
    createBuildUploadFile: (uploadId: string, fileName: string, fileSize: number) =>
      create<Resource<"buildUploadFiles", { uploadOperations: AscUploadOperation[] }>>(
        "buildUploadFiles",
        { fileName, fileSize, uti: "com.apple.ipa", assetType: "ASSET" },
        { buildUpload: { data: relation("buildUploads", uploadId) } },
      ),
    async commitBuildUploadFile(id: string, hash: string) {
      const response = await send(resourcePath("buildUploadFiles", id), "PATCH", {
        data: {
          ...relation("buildUploadFiles", id),
          attributes: { uploaded: true, sourceFileChecksums: { file: { hash, algorithm: "MD5" } } },
        },
      })
      await response.body?.cancel().catch(() => {})
    },
    async getBuildUploadState(id: string, deadline: AbortSignal): Promise<AscUploadState> {
      const response = await send(resourcePath("buildUploads", id), "GET", undefined, deadline)
      const data = await readData<Resource<"buildUploads", { state?: AscUploadState }>>(response)
      const state = data?.attributes?.state
      if (typeof state?.state !== "string") throw new Error("App Store Connect returned no build upload state.")
      return state
    },
    safeDiagnostic,
    listCertificates: () => list<AscCertificate>("certificates"),
    createCertificate: (csr: string, type: CertificateType) =>
      create<AscCertificate>("certificates", { csrContent: csr, certificateType: type }),
    async revokeCertificate(id: string) {
      await send(resourcePath("certificates", id), "DELETE")
    },
    setTestFlightNotes,
    async verify() {
      const response = await send("/v1/apps?limit=1")
      await response.body?.cancel()
    },
    listBundleIds: (identifier?: string) =>
      list<AscBundleId>("bundleIds", identifier ? { "filter[identifier]": identifier } : {}),
    async findBundleId(identifier: string) {
      return (await list<AscBundleId>("bundleIds", { "filter[identifier]": identifier })).find(
        (bundle) => bundle.attributes.identifier === identifier && bundle.attributes.platform !== "MAC_OS",
      )
    },
    createBundleId: (name: string, identifier: string, platform: "IOS" | "MAC_OS" | "UNIVERSAL" = "IOS") =>
      create<AscBundleId>("bundleIds", { name, identifier, platform }),
    listProfiles: (bundleId?: string) =>
      list<AscProfile>(bundleId ? `bundleIds/${encodeURIComponent(bundleId)}/profiles` : "profiles", {
        include: "certificates",
      }),
    createProfile: (
      name: string,
      type: ProfileType,
      bundleId: string,
      certificates: string[],
      devices: string[] = [],
    ) =>
      create<AscProfile>(
        "profiles",
        { name, profileType: type },
        {
          bundleId: { data: relation("bundleIds", bundleId) },
          certificates: { data: certificates.map((id) => relation("certificates", id)) },
          ...(devices.length ? { devices: { data: devices.map((id) => relation("devices", id)) } } : {}),
        },
      ),
    async deleteProfile(id: string) {
      await send(resourcePath("profiles", id), "DELETE")
    },
    listDevices: () => list<AscDevice>("devices"),
    registerDevice: (name: string, udid: string, platform: "IOS" = "IOS") =>
      create<AscDevice>("devices", { name, udid, platform }),
  }
}

export type AscClient = ReturnType<typeof ascClient>
