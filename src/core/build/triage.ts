import type { BuildTriage, Os } from "../model"

/** What the triage rules know about the failed build. */
export interface TriageContext {
  os: Os
  runner: string
  /** Toolchain versions on the runner, e.g. { jdk: "21", jdkVendor: "Temurin" } */
  toolchain?: { jdk?: string; jdkVendor?: string; xcode?: string; node?: string }
  /** Earlier passing builds that used a different JDK, e.g. [{ id: 41, jdk: "17" }] */
  passedWith?: { id: number; jdk?: string; xcode?: string }[]
}

interface Match {
  line: string
  index: number
  groups: string[]
}

interface Rule {
  id: string
  os?: Os
  /** First matching pattern wins; the matching line is the one shown highlighted. */
  pattern: RegExp
  explain(m: Match, ctx: TriageContext): Omit<BuildTriage, "logLine" | "logTotal">
}

/** Java class-file major version → JDK release (major 65 = JDK 21). */
const jdkForMajor = (major: number) => String(major - 44)

const passedList = (ctx: TriageContext, key: "jdk" | "xcode", value: string | undefined) => {
  const ids = (ctx.passedWith ?? []).filter((b) => b[key] && b[key] !== value).map((b) => `#${b.id}`)
  if (ids.length === 0) return ""
  const which = ids.length === 1 ? `Build ${ids[0]}` : `Builds ${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`
  const used = (ctx.passedWith ?? []).find((b) => b[key] && b[key] !== value)?.[key]
  return ` ${which} used ${key === "jdk" ? "JDK" : "Xcode"} ${used} and passed.`
}

/**
 * Known failures, most specific first. Each rule turns the raw error into
 * what happened, why, and what to do (Doop frame 12).
 */
export const RULES: Rule[] = [
  {
    id: "framework-cli-missing",
    pattern: /\b(exact|flutter): command not found|\b(Flutter) SDK not found/i,
    explain({ groups }) {
      const tool = groups[0] || "flutter"
      const url =
        tool.toLowerCase() === "exact"
          ? "https://github.com/expo/exact"
          : "https://docs.flutter.dev/get-started/install"
      return {
        summary: `${tool} missing`,
        title: `The ${tool} toolchain is unavailable`,
        cause: `The runner could not find ${tool}.`,
        fix: `Get the toolchain from ${url} and add it to PATH on the runner.`,
      }
    },
  },
  {
    id: "jdk-class-version",
    os: "android",
    pattern: /Unsupported class file major version (\d+)/,
    explain(m, ctx) {
      const found = ctx.toolchain?.jdk ?? jdkForMajor(Number(m.groups[0]))
      const vendor = ctx.toolchain?.jdkVendor ? ` (${ctx.toolchain.jdkVendor})` : ""
      return {
        summary: "JDK 17 needed",
        title: "Kotlin compile failed: Android Gradle Plugin 8.9 needs JDK 17",
        cause: `${ctx.runner} is on JDK ${found}${vendor}.${passedList(ctx, "jdk", found)}`,
        fix: `Pin JDK 17 on ${ctx.runner}, or set "jdk": "17" in the build profile.`,
        autoFix: {
          label: "Use JDK 17 for this runner & retry",
          command: `shipdeck runners set ${ctx.runner} --jdk 17`,
        },
      }
    },
  },
  {
    id: "agp-requires-java",
    os: "android",
    pattern: /Android Gradle plugin requires Java (\d+) to run\. You are currently using Java (\d+)/,
    explain(m, ctx) {
      const [need, have] = m.groups
      return {
        summary: `JDK ${need} needed`,
        title: `Gradle failed: Android Gradle Plugin needs JDK ${need}`,
        cause: `${ctx.runner} is on JDK ${have}.`,
        fix: `Install JDK ${need} on ${ctx.runner}, or set "jdk": "${need}" in the build profile.`,
        autoFix: {
          label: `Use JDK ${need} for this runner & retry`,
          command: `shipdeck runners set ${ctx.runner} --jdk ${need}`,
        },
      }
    },
  },
  {
    id: "android-jdk-missing",
    os: "android",
    pattern:
      /No Java runtime|Unable to locate a Java Runtime|no ['"]java['"] command could be found|JAVA_HOME is set to an invalid directory/i,
    explain(_m, ctx) {
      return {
        summary: "JDK missing",
        title: "Gradle can't start Java",
        cause: `Java could not run on ${ctx.runner}.`,
        fix: "Install JDK 17 and set JAVA_HOME or add Java to PATH on the runner.",
      }
    },
  },
  {
    id: "android-sdk-missing",
    os: "android",
    pattern: /SDK location not found|ANDROID_HOME (?:is not set|environment variable)/,
    explain(_m, ctx) {
      return {
        summary: "Android SDK missing",
        title: "Gradle can't find the Android SDK",
        cause: `No Android SDK was found on ${ctx.runner}.`,
        fix: "Install the Android SDK, then set ANDROID_HOME in the runner's shell profile.",
      }
    },
  },
  {
    id: "gradle-oom",
    os: "android",
    pattern: /OutOfMemoryError|Java heap space|Metaspace|Gradle build daemon disappeared/,
    explain(_m, ctx) {
      return {
        summary: "Out of memory",
        title: "Gradle ran out of memory",
        cause: `The Gradle daemon on ${ctx.runner} hit its heap limit.`,
        fix: 'Raise org.gradle.jvmargs (e.g. "-Xmx4g") in gradle.properties, or build fewer variants in parallel.',
        autoFix: { label: "Give Gradle 4 GB & retry", command: "shipdeck build --retry --gradle-heap 4g" },
      }
    },
  },
  {
    id: "keystore-password",
    os: "android",
    pattern: /Keystore was tampered with, or password was incorrect|Failed to read key .* from store/,
    explain() {
      return {
        summary: "Keystore password wrong",
        title: "Signing failed: the keystore password doesn't match",
        cause: "The upload keystore in the vault couldn't be opened with the stored password.",
        fix: "Re-enter the keystore password in Credentials (c), or import the keystore again.",
      }
    },
  },
  {
    id: "no-provisioning-profile",
    os: "ios",
    pattern: /No profiles for '([^']+)' were found|requires a provisioning profile/,
    explain(m) {
      const bundle = m.groups[0] ? ` for ${m.groups[0]}` : ""
      return {
        summary: "Profile missing",
        title: `Signing failed: no provisioning profile${bundle}`,
        cause: "The vault has no profile that matches this bundle ID and distribution type.",
        fix: "Open Credentials and generate a profile, or import one.",
        autoFix: { label: "Generate profile & retry", command: "shipdeck credentials generate --profile" },
      }
    },
  },
  {
    id: "cert-expired",
    os: "ios",
    pattern: /certificate .* (?:has expired|is not valid)|CSSMERR_TP_CERT_EXPIRED/i,
    explain() {
      return {
        summary: "Certificate expired",
        title: "Signing failed: the distribution certificate has expired",
        cause: "Apple no longer accepts builds signed with this certificate.",
        fix: "Renew the certificate in Credentials (r), then retry.",
        autoFix: { label: "Renew certificate & retry", command: "shipdeck credentials renew --certificate" },
      }
    },
  },
  {
    id: "pod-install",
    os: "ios",
    pattern: /CocoaPods could not find compatible versions for pod "([^"]+)"/,
    explain(m) {
      return {
        summary: "Pod versions clash",
        title: `pod install failed: no compatible version of ${m.groups[0]}`,
        cause: "Podfile.lock pins a version that the current native dependencies don't allow.",
        fix: "Run pod install --repo-update, or delete ios/Podfile.lock and rebuild.",
        autoFix: { label: "Update pod repo & retry", command: "shipdeck build --retry --pod-repo-update" },
      }
    },
  },
  {
    id: "xcode-sdk",
    os: "ios",
    pattern: /requires a minimum Xcode version of ([\d.]+)|SDK "iphoneos([\d.]+)" cannot be located/,
    explain(m, ctx) {
      const need = m.groups[0] || m.groups[1] || "a newer version"
      return {
        summary: `Xcode ${need} needed`,
        title: `Build failed: this project needs Xcode ${need}`,
        cause: `${ctx.runner} has Xcode ${ctx.toolchain?.xcode ?? "an older version"}.${passedList(ctx, "xcode", ctx.toolchain?.xcode)}`,
        fix: `Install Xcode ${need} on ${ctx.runner}, or run the build on another Mac.`,
      }
    },
  },
  {
    // Swift 6 strict-concurrency errors inside a package (seen: Expo SDK 58's expo-modules-jsi with
    // Xcode 26.0–26.3). The package was written for a newer Swift compiler than this Xcode has.
    id: "swift-concurrency-dependency",
    os: "ios",
    pattern:
      /node_modules\/((?:@[^/]+\/)?[^/]+)\/.*\.swift:\d+:\d+: error: .*(?:risks causing data races|data race|actor-isolated|Sendable)/,
    explain(m, ctx) {
      const pkg = m.groups[0] ?? "a dependency"
      const xcode = ctx.toolchain?.xcode
      return {
        summary: "Newer Xcode needed",
        title: `Swift compile failed in ${pkg}: it needs a newer Swift compiler`,
        cause: `${ctx.runner} has Xcode ${xcode ?? "an older version"}, whose Swift compiler rejects ${pkg}'s concurrency code. expo run:ios fails the same way; it isn't your code.`,
        fix: `Update Xcode on ${ctx.runner} to the latest release, or build on a runner with a newer Xcode.`,
      }
    },
  },
  {
    id: "node-modules",
    pattern: /Cannot find module '([^']+)'|Unable to resolve module ([^\s]+)/,
    explain(m) {
      const mod = m.groups[0] || m.groups[1]
      return {
        summary: "Module missing",
        title: `Bundling failed: can't find ${mod}`,
        cause: "A package the app imports isn't installed, or the lockfile is out of date.",
        fix: `Install ${mod}, commit the lockfile, then retry.`,
      }
    },
  },
]

const GENERIC_ERROR =
  /^(?:e: |error: |FAILURE: |\*\* (?:ARCHIVE|BUILD) FAILED \*\*|❌ |(?=Gradle task assembleRelease failed\b))/

/**
 * Read a failed build's log and explain the first known problem. Falls back to
 * the first line that looks like an error, so the screen always has something to point at.
 * `lines` are the log lines in order; `firstLine` is the number of lines[0] in the full log.
 */
/**
 * Only the known rules. Run this over the whole log: xcodebuild and Gradle keep going after the
 * first real error, so it can sit thousands of lines before the end.
 */
export function matchRule(lines: string[], ctx: TriageContext, firstLine = 1): BuildTriage | undefined {
  const logTotal = firstLine + lines.length - 1
  for (const rule of RULES) {
    if (rule.os && rule.os !== ctx.os) continue
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? ""
      const m = rule.pattern.exec(line)
      if (!m) continue
      return {
        ...rule.explain({ line, index: i, groups: m.slice(1).map((g) => g ?? "") }, ctx),
        logLine: firstLine + i,
        logTotal,
      }
    }
  }
  return undefined
}

export function triage(lines: string[], ctx: TriageContext, firstLine = 1): BuildTriage | undefined {
  const known = matchRule(lines, ctx, firstLine)
  if (known) return known
  const logTotal = firstLine + lines.length - 1
  const i = lines.findIndex((l) => GENERIC_ERROR.test(l))
  if (i < 0) return undefined
  const raw = (lines[i] ?? "").trim()
  const line = raw.replace(GENERIC_ERROR, "").trim() || raw.replace(/\*/g, "").trim()
  return {
    summary: "build failed",
    title: line.length > 90 ? `${line.slice(0, 89)}…` : line,
    cause: "ShipDeck doesn't recognise this error yet.",
    fix: "Open the full log with l. If you find the cause, a triage rule PR is very welcome.",
    logLine: firstLine + i,
    logTotal,
  }
}
