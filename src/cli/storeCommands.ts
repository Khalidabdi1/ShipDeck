import { mkdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import { createInterface } from "node:readline/promises"
import { Writable } from "node:stream"
import { parseArgs } from "node:util"
import { buildDirectory } from "../core/build/plan"
import { defaultConfig } from "../core/config"
import { playKeyName, signingMetadata, storedAscKey } from "../core/credentials/accounts"
import { exportKeystore, importKeystore } from "../core/credentials/android"
import { ascClient, ascToken, type StoreFetch } from "../core/credentials/asc"
import type { SigningSpawn } from "../core/credentials/command"
import { credentialRows, exportIosSigning, generateDistribution, renew } from "../core/credentials/ios"
import { loadConfig, releaseNotes } from "../core/deck"
import { registerDevices } from "../core/devices"
import type { Actor, Build, Credential } from "../core/model"
import { vaultDir } from "../core/paths"
import { findProjectRoot, readProject } from "../core/project"
import { STORE_LIMITS, storeLength } from "../core/releasenotes"
import { openStore } from "../core/store"
import { canSubmitBuild, submitBuild } from "../core/submit"
import { type AppStoreTransport, appStoreKeyScope } from "../core/submit/appstore"
import { maxUploadWaitMs } from "../core/submit/appstore-api"
import { type IpaMetadata, readIpaMetadata } from "../core/submit/ipa"
import { playKeyScope, playToken } from "../core/submit/play"
import { openVault, type Vault } from "../core/vault"
import { refuseAgent } from "./agentGuard"

export const STORE_USAGE = {
  credentials: [
    "shipdeck credentials [list] [--json]",
    "shipdeck credentials asc-key --key-id K --issuer-id I --p8 <path> [--no-verify] [--json]",
    "shipdeck credentials ios generate|renew --bundle-id B [--distribution store|internal] [--json]",
    "shipdeck credentials android import --keystore <path> --alias A [--json]",
    "shipdeck credentials play-key --json-key <path> [--json]",
    "Android passwords use SHIPDECK_KEYSTORE_PASSWORD and SHIPDECK_KEY_PASSWORD or a terminal prompt.",
  ],
  devices: ["shipdeck devices [list] [--json]", "shipdeck devices add --name N --udid U [--json]"],
  submit: [
    "shipdeck submit --build <id|latest> --to app-store [--via api|altool] [--no-wait] [--wait-timeout <seconds>] [--notes <file>] [--yes] [--json]",
    "shipdeck submit --ipa <path> --to app-store [--bundle-id <id>] [--via api|altool] [--no-wait] [--wait-timeout <seconds>] [--notes <file>] [--yes] [--json]",
    "shipdeck submit --build <id|latest> --to play [--track internal|alpha|beta|production] [--rollout 10] [--notes <file>] [--yes] [--json]",
    "shipdeck submit --aab <path> --to play [--package <id>] [--track internal|alpha|beta|production] [--rollout 10] [--notes <file>] [--yes] [--json]",
  ],
} as const

type Command = keyof typeof STORE_USAGE
type Target = "app-store" | "play"
interface CommandTools {
  fetch?: StoreFetch
  spawn?: SigningSpawn
}

const flag = { type: "boolean" } as const
const option = { type: "string" } as const
export const humanApprover: Actor = { kind: "human", name: "you" }

function usage(command: Command, invalid = false): number {
  const display = invalid ? console.error : console.log
  display(STORE_USAGE[command].join("\n"))
  return invalid ? 2 : 0
}

function print(json: boolean | undefined, result: unknown, summary: string) {
  console.log(json ? JSON.stringify(result) : summary)
}

/** Muting the readline output also suppresses redisplay when a pasted password wraps. */
async function password(variable: string, label: string): Promise<string> {
  const supplied = process.env[variable]
  if (supplied !== undefined) return supplied
  if (!process.stdin.isTTY) throw new Error(`Set ${variable} to import a keystore without a terminal.`)
  const output = new Writable({
    write(_chunk, _encoding, callback) {
      callback()
    },
  })
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  process.stderr.write(`${label}: `)
  try {
    return await prompt.question("")
  } finally {
    prompt.close()
    process.stderr.write("\n")
  }
}

export async function projectAsc(vault: Vault, root?: string, request?: StoreFetch) {
  const submit = root ? (await loadConfig(root)).config.submit : undefined
  const key = storedAscKey(vault, submit)
  if (!key) throw new Error("Run shipdeck credentials asc-key --key-id K --issuer-id I --p8 <path> first.")
  const p8 = await vault.getText(appStoreKeyScope, key.vaultEntry)
  return ascClient({ key: { ...key, p8 }, fetch: request })
}

export async function changeIosSigning({
  root,
  vault,
  bundleId,
  action,
  internal,
  fetch: request,
  spawn,
}: CommandTools & { root?: string; vault: Vault; bundleId: string; action: "generate" | "renew"; internal: boolean }) {
  const asc = await projectAsc(vault, root, request)
  const devices = internal
    ? (await asc.listDevices()).filter(({ attributes }) => attributes.status === "ENABLED").map(({ id }) => id)
    : undefined
  const team = root ? (await loadConfig(root)).config.submit?.ios?.appleTeamId : undefined
  return (action === "generate" ? generateDistribution : renew)({
    asc,
    vault,
    bundleId,
    team,
    spawn,
    type: internal ? "IOS_APP_ADHOC" : "IOS_APP_STORE",
    devices,
  })
}

export async function importAndroidSigning(vault: Vault, path: string, alias: string, spawn?: SigningSpawn) {
  await importKeystore({
    vault,
    path,
    alias,
    spawn,
    storePassword: await password("SHIPDECK_KEYSTORE_PASSWORD", "Keystore password"),
    keyPassword: await password("SHIPDECK_KEY_PASSWORD", "Key password"),
  })
}

/** Export only on explicit request, into a new private directory without overwriting files. */
export async function exportSigning(vault: Vault, row: Credential, directory: string) {
  const files = row.os === "ios" ? await exportIosSigning(vault, row) : await exportKeystore(vault)
  mkdirSync(directory, { mode: 0o700 })
  try {
    for (const [name, contents] of Object.entries(files)) {
      writeFileSync(join(directory, name), contents, { mode: 0o600, flag: "wx" })
    }
  } catch (error) {
    rmSync(directory, { recursive: true, force: true })
    throw error
  }
}

/** Older records can be tied to this project by their per-build artifact directory. */
export function buildBelongsToProject(build: Build, canonicalRoot: string): boolean {
  if (build.projectRoot !== undefined) return build.projectRoot === canonicalRoot
  if (!build.artifact) return false
  try {
    return realpathSync(build.artifact).startsWith(buildDirectory(canonicalRoot, build.os, build.id) + sep)
  } catch {
    return false
  }
}

export async function submitProjectBuild({
  root,
  vault,
  store,
  build,
  target,
  track,
  rollout,
  notes,
  approvedBy,
  binary,
  via,
  wait,
  waitTimeoutMs,
  fetch: request,
  spawn,
}: CommandTools & {
  root?: string
  vault: Vault
  store: Parameters<typeof submitBuild>[0]["store"]
  build: Build
  target: Target
  track?: string
  rollout?: number
  notes?: string
  approvedBy: Actor
  binary?: { identifier: string; ipaMetadata?: IpaMetadata }
  via?: AppStoreTransport
  wait?: boolean
  waitTimeoutMs?: number
}) {
  if (!canSubmitBuild(build, target)) throw new Error("Select a successful build with a compatible store artifact.")
  const artifact = build.artifact
  if (!artifact || !(await Bun.file(artifact).exists())) throw new Error("The build artifact is missing.")
  const config = root ? (await loadConfig(root)).config : defaultConfig()
  const maxNotes = target === "play" ? STORE_LIMITS.play : STORE_LIMITS.testflight
  if (notes !== undefined && storeLength(notes) > maxNotes) {
    throw new Error(`Release notes for ${target} must be at most ${maxNotes} characters.`)
  }
  const generated = notes === undefined && root && !binary ? (await releaseNotes(root))?.text : undefined
  const defaultNotes = generated && [...generated].slice(0, maxNotes).join("")
  const common = { build, store, vault, approvedBy, notes: notes ?? defaultNotes }
  if (target === "app-store") {
    const key = storedAscKey(vault, config.submit)
    if (!key) throw new Error("Run shipdeck credentials asc-key --key-id K --issuer-id I --p8 <path> first.")
    if (wait === false && notes) console.warn("Warning: TestFlight release notes are skipped with --no-wait.")
    const metadata = binary?.ipaMetadata
    return submitBuild({
      ...common,
      target,
      track: "testflight",
      key,
      spawn,
      fetch: request,
      via,
      wait,
      waitTimeoutMs,
      metadata,
      async publishNotes(text, uploadedAfter) {
        const p8 = await vault.getText(appStoreKeyScope, key.vaultEntry)
        const asc = ascClient({ key: { ...key, p8 }, fetch: request })
        const { bundleId, version, buildNumber } = metadata ?? (await readIpaMetadata(artifact))
        await asc.setTestFlightNotes({
          appId: binary ? undefined : config.submit?.ios?.ascAppId,
          bundleId,
          version,
          buildNumber,
          notes: text,
          uploadedAfter,
        })
      },
    })
  }
  if (!vault.has(playKeyScope, playKeyName)) {
    throw new Error("Run shipdeck credentials play-key --json-key <path> first.")
  }
  const androidPackage = binary?.identifier ?? (root && (await readProject(root)).androidPackage)
  if (!androidPackage) throw new Error("Set expo.android.package before submitting to Google Play.")
  return submitBuild({
    ...common,
    target,
    track: track ?? config.submit?.android?.track ?? "internal",
    rollout,
    packageName: androidPackage,
    fetch: request,
  })
}

async function approve(label: string, target: Target, yes?: boolean): Promise<boolean> {
  if (yes) return true
  if (!process.stdin.isTTY) return false
  const prompt = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return /^y(es)?$/i.test((await prompt.question(`Upload ${label} to ${target}? [y/N] `)).trim())
  } finally {
    prompt.close()
  }
}

function parseStoreArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      json: flag,
      yes: flag,
      "no-verify": flag,
      help: { ...flag, short: "h" },
      "key-id": option,
      "issuer-id": option,
      p8: option,
      "bundle-id": option,
      distribution: option,
      keystore: option,
      alias: option,
      "json-key": option,
      name: option,
      udid: option,
      build: option,
      ipa: option,
      aab: option,
      package: option,
      to: option,
      via: option,
      "no-wait": flag,
      "wait-timeout": option,
      track: option,
      rollout: option,
      notes: option,
    },
  })
}

export async function storeCommand(command: Command, args: string[], cwd = process.cwd(), tools: CommandTools = {}) {
  let parsed: ReturnType<typeof parseStoreArgs>
  try {
    parsed = parseStoreArgs(args)
  } catch {
    return usage(command, true)
  }
  const { values, positionals, tokens } = parsed
  if (values.help) return usage(command)
  const [action = "list", sub] = positionals
  const allowed = (required: string[] = [], optional: string[] = []) =>
    required.every((name) =>
      tokens.some((token) => token.kind === "option" && token.name === name && token.value?.trim()),
    ) && tokens.every((token) => token.kind !== "option" || [...required, ...optional, "json"].includes(token.name))

  try {
    if (command === "credentials") {
      if (action === "list" && positionals.length <= 1 && allowed()) {
        const rows = credentialRows(signingMetadata())
        print(values.json, rows, rows.map((row) => [row.os, row.name, row.detail, row.state].join("\t")).join("\n"))
      } else if (
        action === "asc-key" &&
        positionals.length === 1 &&
        allowed(["key-id", "issuer-id", "p8"], ["no-verify"]) &&
        /^[a-z\d]{1,64}$/i.test(values["key-id"] ?? "") &&
        /^[a-z\d-]+$/i.test(values["issuer-id"] ?? "")
      ) {
        const keyId = values["key-id"] ?? ""
        const issuerId = values["issuer-id"] ?? ""
        const p8 = await Bun.file(resolve(cwd, values.p8 ?? "")).text()
        const key = { keyId, issuerId, p8 }
        if (values["no-verify"]) await ascToken(key)
        else await ascClient({ key, fetch: tools.fetch }).verify()
        const vault = await openVault(vaultDir())
        await vault.put(appStoreKeyScope, `AuthKey_${keyId}.p8`, p8, { kind: "store-key", info: { keyId, issuerId } })
        print(values.json, { keyId, issuerId }, "Stored the App Store Connect key.")
      } else if (action === "play-key" && positionals.length === 1 && allowed(["json-key"])) {
        const raw = await Bun.file(resolve(cwd, values["json-key"] ?? "")).text()
        try {
          const account = JSON.parse(raw) as Partial<Parameters<typeof playToken>[0]> | null
          if (
            typeof account?.client_email !== "string" ||
            !account.client_email ||
            typeof account.private_key !== "string" ||
            (account.private_key_id !== undefined && typeof account.private_key_id !== "string")
          )
            throw new Error()
          await playToken({
            client_email: account.client_email,
            private_key: account.private_key,
            private_key_id: account.private_key_id,
          })
        } catch {
          throw new Error("Invalid Google service-account JSON or private key.")
        }
        await (await openVault(vaultDir())).put(playKeyScope, playKeyName, raw, { kind: "store-key" })
        print(values.json, { stored: true }, "Stored the Google Play service-account key.")
      } else if (
        action === "ios" &&
        (sub === "generate" || sub === "renew") &&
        positionals.length === 2 &&
        allowed(["bundle-id"], ["distribution"]) &&
        /^[a-z\d.-]+$/i.test(values["bundle-id"] ?? "") &&
        [undefined, "store", "internal"].includes(values.distribution)
      ) {
        const result = await changeIosSigning({
          ...tools,
          root: findProjectRoot(cwd),
          vault: await openVault(vaultDir()),
          bundleId: values["bundle-id"] ?? "",
          action: sub,
          internal: values.distribution === "internal",
        })
        print(values.json, result, sub === "renew" ? "Renewed iOS signing." : "Generated iOS signing.")
      } else if (
        action === "android" &&
        sub === "import" &&
        positionals.length === 2 &&
        allowed(["keystore", "alias"])
      ) {
        await importAndroidSigning(
          await openVault(vaultDir()),
          resolve(cwd, values.keystore ?? ""),
          values.alias ?? "",
          tools.spawn,
        )
        print(values.json, { alias: values.alias }, "Imported the Android keystore.")
      } else return usage(command, true)
      return 0
    }

    if (command === "devices") {
      const list = action === "list" && positionals.length <= 1 && allowed()
      const add = action === "add" && positionals.length === 1 && allowed(["name", "udid"])
      if (!list && !add) return usage(command, true)
      const root = findProjectRoot(cwd)
      const config = root ? (await loadConfig(root)).config.submit : undefined
      const key = storedAscKey(signingMetadata(), config)
      if (list && !key) {
        print(values.json, [], "No App Store Connect key configured.")
        return 0
      }
      const asc = await projectAsc(await openVault(vaultDir()), root, tools.fetch)
      const devices = list
        ? await asc.listDevices()
        : await registerDevices({
            asc,
            devices: [{ name: values.name?.trim() ?? "", udid: values.udid?.trim() ?? "" }],
          })
      print(
        values.json,
        devices,
        devices
          .map(({ attributes }) => `${attributes.name}\t${attributes.udid}\t${attributes.status ?? ""}`)
          .join("\n"),
      )
      return 0
    }

    const target = values.to
    const buildId = values.build
    const binaryOption = values.ipa !== undefined ? "ipa" : values.aab !== undefined ? "aab" : undefined
    const artifactPath = binaryOption && values[binaryOption]
    const idOption = binaryOption === "ipa" ? "bundle-id" : "package"
    const identifier = binaryOption && values[idOption]
    const rollout = values.rollout === undefined ? undefined : Number(values.rollout)
    const via = values.via
    const waitTimeoutMs = values["wait-timeout"] === undefined ? undefined : Number(values["wait-timeout"]) * 1000
    if (
      positionals.length ||
      !allowed(
        [binaryOption ?? "build", "to"],
        [
          "track",
          "rollout",
          "notes",
          "yes",
          ...(target === "app-store" ? ["via", "no-wait", "wait-timeout"] : []),
          ...(binaryOption ? [idOption] : []),
        ],
      ) ||
      (target !== "app-store" && target !== "play") ||
      (binaryOption &&
        (target !== (binaryOption === "ipa" ? "app-store" : "play") ||
          (identifier !== undefined && !/^[a-z\d][a-z\d._-]*$/i.test(identifier)))) ||
      (!binaryOption &&
        buildId !== "latest" &&
        (!/^[1-9]\d*$/.test(buildId ?? "") || !Number.isSafeInteger(Number(buildId)))) ||
      (target === "app-store" && (values.track !== undefined || rollout !== undefined)) ||
      (via !== undefined && via !== "api" && via !== "altool") ||
      (waitTimeoutMs !== undefined &&
        (!/^\d+$/.test(values["wait-timeout"] ?? "") || waitTimeoutMs <= 0 || waitTimeoutMs > maxUploadWaitMs)) ||
      (values.track !== undefined && !["internal", "alpha", "beta", "production"].includes(values.track)) ||
      (rollout !== undefined && (!/^\d+$/.test(values.rollout ?? "") || rollout <= 0 || rollout > 100))
    ) {
      return usage(command, true)
    }
    const root = findProjectRoot(cwd)
    if (!root && !binaryOption) throw new Error(`No supported project found from ${cwd}.`)
    refuseAgent("Store submission")
    if (!process.stdin.isTTY && !values.yes) throw new Error("Store submission requires --yes without a terminal.")

    const store = openStore()
    try {
      const canonical = root && realpathSync(root)
      let build: Build
      let binary: Parameters<typeof submitProjectBuild>[0]["binary"]
      let notes: string | undefined
      let label: string
      if (binaryOption && artifactPath) {
        const artifact = resolve(cwd, artifactPath)
        if (!artifact.toLowerCase().endsWith(`.${binaryOption}`)) {
          throw new Error(`--${binaryOption} requires a .${binaryOption} file.`)
        }
        if (!statSync(artifact, { throwIfNoEntry: false })?.isFile()) {
          throw new Error(`The .${binaryOption} file does not exist: ${artifact}`)
        }
        const project = target === "play" && !identifier && root ? await readProject(root) : undefined
        label = basename(artifact)
        notes = values.notes === undefined ? undefined : await Bun.file(resolve(cwd, values.notes)).text()
        if (!(await approve(label, target, values.yes))) throw new Error("Store submission was declined.")
        const ipaMetadata = target === "app-store" ? await readIpaMetadata(artifact) : undefined
        if (ipaMetadata && identifier && ipaMetadata.bundleId !== identifier) {
          throw new Error("The IPA bundle ID does not match --bundle-id.")
        }
        const appId = ipaMetadata?.bundleId ?? identifier ?? project?.androidPackage
        if (!appId) throw new Error(`Specify --${idOption} or set it in the project before submitting.`)
        binary = { identifier: appId, ipaMetadata }
        // Submissions reference a build record. Record the imported artifact only after approval.
        build = store.insertBuild({
          os: target === "app-store" ? "ios" : "android",
          profile: "imported",
          runner: "local",
          by: humanApprover,
          version: ipaMetadata?.version ?? project?.version ?? "",
          buildNumber: Number(ipaMetadata?.buildNumber ?? project?.buildNumber ?? 0) || 0,
          xcodeVersion: ipaMetadata?.xcodeVersion,
          commit: "",
          branch: "",
          createdAt: Date.now(),
          state: "ok",
          steps: [],
          artifact,
        })
      } else {
        const existing = store
          .listBuilds(-1)
          .find(
            (entry) =>
              canonical &&
              buildBelongsToProject(entry, canonical) &&
              (buildId === "latest" ? canSubmitBuild(entry, target) : entry.id === Number(buildId)),
          )
        if (!existing || !canSubmitBuild(existing, target))
          throw new Error("No matching successful build for this project and store.")
        build = existing
        label = `build #${build.id}`
        notes = values.notes === undefined ? undefined : await Bun.file(resolve(cwd, values.notes)).text()
        if (!(await approve(label, target, values.yes))) throw new Error("Store submission was declined.")
      }
      const result = await submitProjectBuild({
        ...tools,
        root,
        store,
        vault: await openVault(vaultDir()),
        build,
        target,
        track: values.track,
        rollout,
        notes,
        approvedBy: humanApprover,
        binary,
        via,
        wait: !values["no-wait"],
        waitTimeoutMs,
      })
      print(
        values.json,
        result,
        `Submitted ${label} to ${target}.${result.uploadId ? ` Upload ID: ${result.uploadId}` : ""}`,
      )
      return 0
    } finally {
      store.close()
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Store command failed."
    if (values.json) console.log(JSON.stringify({ error: message }))
    else console.error(message)
    return 1
  }
}
