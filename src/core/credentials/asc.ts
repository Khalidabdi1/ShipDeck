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

function retryDelay(value: string | null): number {
  if (!value) return 1000
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, delay) : 1000
}

const relation = (type: string, id: string) => ({ type, id })
const resourcePath = (type: string, id: string) => `/v1/${type}/${encodeURIComponent(id)}`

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

  async function send(path: string, method = "GET", body?: object): Promise<Response> {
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
          signal: AbortSignal.timeout(60_000),
        })
      } catch {
        throw new Error("App Store Connect request failed.")
      }
    }
    let response = await call()
    if (response.status === 429) {
      await response.body?.cancel()
      await sleep(retryDelay(response.headers.get("Retry-After")))
      bearer = await token()
      response = await call()
    }
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as {
        errors?: { title?: unknown; detail?: unknown }[]
      } | null
      const safe = (value: unknown) => (typeof value === "string" ? redact(value, bearer, key.p8) : undefined)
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
    return ((await response.json()) as { data: T }).data
  }

  return {
    listCertificates: () => list<AscCertificate>("certificates"),
    createCertificate: (csr: string, type: CertificateType) =>
      create<AscCertificate>("certificates", { csrContent: csr, certificateType: type }),
    async revokeCertificate(id: string) {
      await send(resourcePath("certificates", id), "DELETE")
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
