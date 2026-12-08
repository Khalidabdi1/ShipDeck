/** Release notes from git (Doop frame 16): pick user-facing commits, write store text, check store limits. */

export interface Commit {
  sha: string
  /** Conventional-commit type, or "other" */
  type: string
  scope?: string
  breaking: boolean
  /** Subject without the type prefix */
  text: string
}

/** Types that users notice; everything else starts unticked. */
export const USER_FACING = new Set(["feat", "fix", "perf"])

/** Store limits for the "What's new" text, in characters. */
export const STORE_LIMITS = { play: 500, testflight: 4000, appStore: 4000 } as const

const CONVENTIONAL = /^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/

/** Parse one commit subject, e.g. "feat(map)!: New tide chart". */
export function parseSubject(sha: string, subject: string): Commit {
  const m = CONVENTIONAL.exec(subject.trim())
  if (!m) return { sha, type: "other", breaking: false, text: subject.trim() }
  const [, type = "other", scope, bang, text = ""] = m
  return {
    sha,
    type: type.toLowerCase(),
    ...(scope ? { scope } : {}),
    breaking: Boolean(bang),
    text: text.trim(),
  }
}

/** Commits are picked by default when they are user-facing; merges and reverts never are. */
export function pickedByDefault(c: Commit): boolean {
  return USER_FACING.has(c.type) || c.breaking
}

/** Bullet list for the stores, features first, then fixes. */
export function storeText(commits: Commit[], picked: ReadonlySet<string>): string {
  const order = (t: string) => (t === "feat" ? 0 : t === "perf" ? 1 : t === "fix" ? 2 : 3)
  return commits
    .filter((c) => picked.has(c.sha))
    .sort((a, b) => order(a.type) - order(b.type))
    .map((c) => `• ${c.text.charAt(0).toUpperCase()}${c.text.slice(1).replace(/\.$/, "")}`)
    .join("\n")
}

/** Length as the stores count it: by Unicode code point. */
export const storeLength = (text: string) => [...text].length

export type GitRunner = (args: string[], cwd: string) => Promise<string>

/** Run a bounded Git command in the project directory. */
export const runGit: GitRunner = async (args, cwd) => {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
    timeout: 3_000,
    killSignal: "SIGKILL",
  })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code !== 0) throw new Error(`git ${args[0]} failed: ${err.trim()}`)
  return out
}

/** The newest tag that looks like a version (v2.3.2 or 2.3.2), if any. */
export async function lastReleaseTag(cwd: string, git: GitRunner = runGit): Promise<string | undefined> {
  try {
    const tag = (await git(["describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "--match", "[0-9]*"], cwd)).trim()
    return tag || undefined
  } catch {
    return undefined
  }
}

/** Commits since `since` (a tag or sha), newest first, without merge commits. */
export async function commitsSince(cwd: string, since?: string, git: GitRunner = runGit): Promise<Commit[]> {
  const range = since ? [`${since}..HEAD`] : ["-n", "50", "HEAD"]
  const out = await git(["log", "--no-merges", "--format=%h%x1f%s%x1e", ...range], cwd)
  return out
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha = "", subject = ""] = r.split("\x1f")
      return parseSubject(sha, subject)
    })
    .filter((c) => !/^Revert "/.test(c.text))
}
