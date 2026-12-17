import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { z } from "zod"

const versionSchema = z.object({
  CFBundleShortVersionString: z.string().min(1),
  CFBundleVersion: z.string().min(1),
})

async function readCommand(argv: string[]): Promise<Uint8Array> {
  const child = Bun.spawn(argv, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 10_000,
    killSignal: "SIGKILL",
  })
  const [output, code] = await Promise.all([new Response(child.stdout).bytes(), child.exited])
  if (code !== 0) throw new Error("Could not read the IPA metadata for TestFlight release notes.")
  return output
}

/** TestFlight notes must target the uploaded version, which may differ from the checkout. */
export async function readIpaVersion(ipa: string): Promise<{ version: string; buildNumber: string }> {
  const listing = new TextDecoder().decode(await readCommand(["unzip", "-Z1", ipa]))
  const path = listing.split(/\r?\n/).find((entry) => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry))
  if (!path) throw new Error("The IPA has no application Info.plist for TestFlight release notes.")
  const dir = mkdtempSync(join(tmpdir(), "shipdeck-ipa-"))
  try {
    const plist = join(dir, "Info.plist")
    // Quote unzip's glob characters so the selected archive entry is read literally.
    const entry = path.replace(/[?*[\\]/g, "\\$&")
    writeFileSync(plist, await readCommand(["unzip", "-p", ipa, entry]))
    const raw = await readCommand(["plutil", "-convert", "json", "-o", "-", plist])
    const { CFBundleShortVersionString, CFBundleVersion } = versionSchema.parse(
      JSON.parse(new TextDecoder().decode(raw)),
    )
    return { version: CFBundleShortVersionString, buildNumber: CFBundleVersion }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
