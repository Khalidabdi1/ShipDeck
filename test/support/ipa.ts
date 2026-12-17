import type { StoreFetch } from "../../src/core/credentials/asc"

export function xmlPlist(bundleId = "com.example.ios", version = "1.2.3", build = "45", xcode = "2620") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Other</key><array><dict><key>CFBundleVersion</key><string>ignored</string></dict></array>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string>
<key>DTXcode</key><string>${xcode}</string>
<key>DTPlatformVersion</key><string>26.2</string>
</dict></plist>`
}

/** Stored ZIP records keep IPA fixtures independent of a ZIP writer or executable. */
export function storedZip(entries: Record<string, string | Buffer>) {
  const files: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [path, contents] of Object.entries(entries)) {
    const name = Buffer.from(path)
    const bytes = Buffer.from(contents)
    const crc = Bun.hash.crc32(bytes)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(bytes.length, 18)
    local.writeUInt32LE(bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    files.push(local, name, bytes)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(bytes.length, 20)
    central.writeUInt32LE(bytes.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    directory.push(central, name)
    offset += local.length + name.length + bytes.length
  }
  const footer = Buffer.alloc(22)
  footer.writeUInt32LE(0x06054b50)
  footer.writeUInt16LE(directory.length / 2, 8)
  footer.writeUInt16LE(directory.length / 2, 10)
  footer.writeUInt32LE(
    directory.reduce((size, part) => size + part.length, 0),
    12,
  )
  footer.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, ...directory, footer])
}

export function ipaBytes(plist: string | Buffer = xmlPlist()) {
  return storedZip({
    "Payload/Demo.app/Info.plist": plist,
    "Payload/Demo.app/PlugIns/Share.appex/Info.plist": xmlPlist("com.example.share", "9.0", "200"),
  })
}

interface UploadState {
  state: string
  errors?: { description: string }[]
  warnings?: { description: string }[]
}

export function fakeAscUpload({
  fileSize,
  appIds = ["apple-app"],
  states = [{ state: "COMPLETE" }],
  failAt,
  failureStatus = 404,
  retryPart,
  ambiguousCommit,
}: {
  fileSize: number
  appIds?: readonly string[]
  states?: UploadState[]
  failAt?: string
  failureStatus?: number
  retryPart?: number
  ambiguousCommit?: "network" | "http"
}) {
  const calls: { label: string; headers: Headers; body?: unknown; query: URLSearchParams }[] = []
  const parts = new Map<number, Buffer>()
  let failedOnce = false
  let reads = 0
  let active = 0
  let peak = 0
  const chunk = Math.ceil(fileSize / 6)
  const operations = Array.from({ length: 6 }, (_, index) => {
    const offset = chunk * index
    return {
      method: "PUT",
      url: `https://uploads.example.test/${index}?signature=private`,
      offset,
      length: Math.min(chunk, fileSize - offset),
      requestHeaders: [
        { name: "X-Upload-Part", value: String(index) },
        { name: "Authorization", value: "must-be-removed" },
      ],
      expiration: "2030-01-01T00:00:00Z",
    }
  })
  const fetch: StoreFetch = async (url, init) => {
    const address = new URL(url)
    const label = `${init?.method} ${address.pathname}`
    const headers = new Headers(init?.headers)
    calls.push({
      label,
      headers,
      query: address.searchParams,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    })
    if (label === failAt) return Response.json({ errors: [{ detail: "Unavailable" }] }, { status: failureStatus })
    if (address.hostname === "uploads.example.test") {
      const index = Number(address.pathname.slice(1))
      if (index === retryPart && !failedOnce) {
        failedOnce = true
        return new Response(null, { status: 503 })
      }
      active++
      peak = Math.max(peak, active)
      try {
        parts.set(index, Buffer.from(await new Response(init?.body).arrayBuffer()))
      } finally {
        active--
      }
      return new Response(null, { status: 200 })
    }
    switch (label) {
      case "GET /v1/apps":
        return Response.json({ data: appIds.map((id) => ({ id, attributes: { bundleId: "com.example.ios" } })) })
      case "POST /v1/buildUploads":
        return Response.json({ data: { id: "upload-id" } })
      case "POST /v1/buildUploadFiles":
        return Response.json({ data: { id: "file-id", attributes: { uploadOperations: operations.toReversed() } } })
      case "PATCH /v1/buildUploadFiles/file-id":
        if (ambiguousCommit === "network") throw new Error("Sensitive transport diagnostic")
        return new Response(null, { status: ambiguousCommit === "http" ? 503 : 204 })
      case "GET /v1/buildUploads/upload-id":
        return Response.json({ data: { attributes: { state: states[Math.min(reads++, states.length - 1)] } } })
      default:
        throw new Error(`Unexpected fake request ${label}`)
    }
  }
  return { fetch, calls, parts, operations, peak: () => peak }
}
