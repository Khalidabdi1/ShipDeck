import { resolve } from "node:path"

export interface IpaMetadata {
  bundleId: string
  version: string
  buildNumber: string
  xcodeVersion?: string
}

const fields = ["CFBundleIdentifier", "CFBundleShortVersionString", "CFBundleVersion", "DTXcode", "DTPlatformVersion"]
const invalidPlist = () => new Error("Could not read the IPA application Info.plist.")

async function readCommand(argv: string[], input?: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const child = Bun.spawn(argv, {
    stdin: input ? new Blob([input]) : "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 10_000,
    killSignal: "SIGKILL",
  })
  const [output, code] = await Promise.all([new Response(child.stdout).bytes(), child.exited])
  if (code !== 0) throw invalidPlist()
  return output
}

/** Read only top-level string and integer values. Other objects in Info.plist are irrelevant here. */
function binaryFields(bytes: Uint8Array): Record<string, unknown> {
  const trailer = bytes.length - 32
  if (trailer < 8) throw invalidPlist()
  function uint(at: number, width: number, end: number): number {
    if (width < 1 || width > 8 || at < 0 || at + width > end) throw invalidPlist()
    let value = 0
    for (const byte of bytes.subarray(at, at + width)) value = value * 256 + byte
    if (!Number.isSafeInteger(value)) throw invalidPlist()
    return value
  }
  const offsetWidth = uint(trailer + 6, 1, bytes.length)
  const refWidth = uint(trailer + 7, 1, bytes.length)
  const count = uint(trailer + 8, 8, bytes.length)
  const root = uint(trailer + 16, 8, bytes.length)
  const table = uint(trailer + 24, 8, bytes.length)
  if (table < 8 || count * offsetWidth > trailer - table) throw invalidPlist()

  function object(ref: number) {
    if (ref >= count) throw invalidPlist()
    const offset = uint(table + ref * offsetWidth, offsetWidth, trailer)
    if (offset < 8) throw invalidPlist()
    const marker = uint(offset, 1, table)
    const type = marker >> 4
    let size = marker & 15
    let start = offset + 1
    if ([5, 6, 7, 13].includes(type) && size === 15) {
      const integer = uint(start++, 1, table)
      if (integer >> 4 !== 1) throw invalidPlist()
      const width = 2 ** (integer & 15)
      size = uint(start, width, table)
      start += width
    }
    return { type, size, start }
  }

  function scalar(ref: number) {
    const { type, size, start } = object(ref)
    if (type === 1) return uint(start, 2 ** size, table)
    if (type !== 5 && type !== 6 && type !== 7) return undefined
    const end = start + size * (type === 6 ? 2 : 1)
    if (end > table) throw invalidPlist()
    return new TextDecoder(type === 6 ? "utf-16be" : "utf-8", { fatal: true }).decode(bytes.subarray(start, end))
  }

  const { type, size, start } = object(root)
  if (type !== 13 || refWidth < 1 || refWidth > 8 || start + size * refWidth * 2 > table) throw invalidPlist()
  const values: Record<string, unknown> = {}
  for (let i = 0; i < size; i++) {
    const key = scalar(uint(start + i * refWidth, refWidth, table))
    if (typeof key === "string" && fields.includes(key)) {
      values[key] = scalar(uint(start + (size + i) * refWidth, refWidth, table))
    }
  }
  return values
}

function xmlText(value: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) =>
    entity.startsWith("#")
      ? String.fromCodePoint(entity.startsWith("#x") ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)))
      : (entities[entity] ?? ""),
  )
}

function xmlFields(xml: string): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  let depth = 0
  let key = ""
  const tokens = /<!--.*?-->|<(key|string|integer)\s*>([^<]*)<\/\1\s*>|<(\/?)(dict|array)\s*(\/?)>/gs
  for (const [, tag, value, closing, container, empty] of xml.matchAll(tokens)) {
    if (container && !empty) {
      if (depth === 1) key = ""
      depth += closing ? -1 : 1
    } else if (depth === 1 && tag && value !== undefined) {
      if (tag === "key") key = xmlText(value)
      else {
        if (fields.includes(key)) values[key] = xmlText(value)
        key = ""
      }
    }
  }
  return values
}

function metadata(values: Record<string, unknown>): IpaMetadata {
  function field(name: string) {
    const value = values[name]
    return typeof value === "string" || typeof value === "number" ? String(value).trim() : ""
  }
  const bundleId = field("CFBundleIdentifier")
  const version = field("CFBundleShortVersionString")
  const buildNumber = field("CFBundleVersion")
  if (!bundleId || !version || !buildNumber) {
    throw new Error(
      "The IPA Info.plist must include CFBundleIdentifier, CFBundleShortVersionString, and CFBundleVersion.",
    )
  }
  // Xcode's encoded version uses its final two digits for the minor and patch versions.
  const xcode = /^(\d+)(\d)(\d)$/.exec(field("DTXcode"))
  const sdk = field("DTPlatformVersion")
  const xcodeVersion = xcode
    ? `${Number(xcode[1])}.${xcode[2]}${xcode[3] === "0" ? "" : `.${xcode[3]}`}`
    : /^\d+(\.\d+){0,2}$/.test(sdk)
      ? sdk
      : undefined
  return { bundleId, version, buildNumber, xcodeVersion }
}

/** Parse plist metadata on hosts without Apple's plutil. */
export function parseIpaPlist(bytes: Uint8Array): IpaMetadata {
  let values: Record<string, unknown>
  try {
    const decoder = new TextDecoder()
    values =
      decoder.decode(bytes.subarray(0, 8)) === "bplist00"
        ? binaryFields(bytes)
        : xmlFields(
            new TextDecoder(bytes[0] === 0xff ? "utf-16le" : bytes[0] === 0xfe ? "utf-16be" : "utf-8").decode(bytes),
          )
  } catch {
    throw invalidPlist()
  }
  return metadata(values)
}

/** Upload and release notes must use the artifact's identity, which can differ from the checkout. */
export async function readIpaMetadata(ipa: string): Promise<IpaMetadata> {
  const archive = resolve(ipa)
  let bytes: Uint8Array<ArrayBuffer>
  try {
    const listing = new TextDecoder().decode(await readCommand(["unzip", "-Z1", archive]))
    const paths = listing.split(/\r?\n/).filter((entry) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry))
    const [path] = paths
    if (!path || paths.length !== 1) throw invalidPlist()
    // Quote unzip's glob characters so the selected archive entry is read literally.
    bytes = await readCommand(["unzip", "-p", archive, path.replace(/[?*[\\]/g, "\\$&")])
  } catch {
    throw new Error(
      "Could not extract a single Payload/*.app/Info.plist from the IPA. Check the archive and unzip installation.",
    )
  }
  const plutil = Bun.which("plutil")
  if (plutil) {
    try {
      const raw = await readCommand([plutil, "-convert", "json", "-o", "-", "-"], bytes)
      return metadata(JSON.parse(new TextDecoder().decode(raw)))
    } catch {
      // Some plutil implementations cannot convert a plist from stdin to JSON.
    }
  }
  return parseIpaPlist(bytes)
}
