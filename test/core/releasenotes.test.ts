import { describe, expect, test } from "bun:test"
import { commitsSince, parseSubject, pickedByDefault, storeLength, storeText } from "../../src/core/releasenotes"

describe("release notes", () => {
  test("parses conventional commits", () => {
    expect(parseSubject("a1", "feat(home): new tide chart on the home screen")).toEqual({
      sha: "a1",
      type: "feat",
      scope: "home",
      breaking: false,
      text: "new tide chart on the home screen",
    })
    expect(parseSubject("a2", "fix!: drop iOS 15").breaking).toBe(true)
    expect(parseSubject("a3", "Update README").type).toBe("other")
  })

  test("picks features and fixes, leaves chores out", () => {
    const types = ["feat", "fix", "perf", "chore", "ci", "docs", "other"]
    const picked = types.map((t) => pickedByDefault({ sha: t, type: t, breaking: false, text: "x" }))
    expect(picked).toEqual([true, true, true, false, false, false, false])
  })

  test("writes features before fixes", () => {
    const commits = [
      parseSubject("1", "fix: checkout total no longer rounds down"),
      parseSubject("2", "chore: bump maps"),
      parseSubject("3", "feat: new tide chart."),
    ]
    const text = storeText(commits, new Set(["1", "3"]))
    expect(text).toBe("• New tide chart\n• Checkout total no longer rounds down")
    expect(storeLength("•é")).toBe(2)
  })

  test("reads git log through the runner", async () => {
    const calls: string[][] = []
    const commits = await commitsSince("/x", "v2.3.2", async (args) => {
      calls.push(args)
      return 'abc\x1ffeat: a\x1e\ndef\x1fRevert "feat: b"\x1e\n'
    })
    expect(calls[0]).toContain("v2.3.2..HEAD")
    expect(commits.map((c) => c.sha)).toEqual(["abc"])
  })
})
