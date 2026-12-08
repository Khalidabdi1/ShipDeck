import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { demoDeck } from "../src/core/demo"
import { pickedByDefault, storeLength, storeText } from "../src/core/releasenotes"
import { App, type AppProps } from "../src/tui/app/App"
import { color } from "../src/tui/theme"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false

type Key = Parameters<Awaited<ReturnType<typeof testRender>>["mockInput"]["pressKey"]>[0]

function clock() {
  let now = 0
  const timers = new Map<() => void, number>()
  return {
    schedule(callback: () => void, ms: number) {
      timers.set(callback, now + ms)
      return () => {
        timers.delete(callback)
      }
    },
    advance(ms: number) {
      now += ms
      for (const [callback, deadline] of timers) {
        if (deadline <= now) {
          timers.delete(callback)
          callback()
        }
      }
    },
  }
}

async function withDeck(
  props: Partial<AppProps>,
  exercise: (screen: {
    frame: () => string
    press: (...keys: Key[]) => Promise<void>
    advance: (ms: number) => Promise<void>
    background: (fragment: string) => number[] | undefined
  }) => Promise<void>,
  width = 112,
) {
  const timer = clock()
  const setup = await testRender(<App deck={demoDeck()} schedule={timer.schedule} {...props} />, {
    width,
    height: 34,
    kittyKeyboard: true,
  })
  try {
    await setup.renderOnce()
    await exercise({
      frame: () => setup.captureCharFrame(),
      press: async (...keys) => {
        for (const key of keys) {
          await act(async () => {
            setup.mockInput.pressKey(key)
          })
        }
        await setup.renderOnce()
      },
      advance: async (ms) => {
        await act(async () => {
          timer.advance(ms)
        })
        await setup.renderOnce()
      },
      background: (fragment) =>
        setup
          .captureSpans()
          .lines.flatMap(({ spans }) => spans)
          .find(({ text }) => text.includes(fragment))
          ?.bg.toInts(),
    })
  } finally {
    await act(async () => {
      await setup.dispose()
    })
  }
}

for (const width of [112, 80]) {
  test(`the ${width}-column footer clears a flash on a keypress or after four seconds`, async () => {
    await withDeck(
      {},
      async ({ press, frame, advance }) => {
        const message = "Filtering isn't available yet: it's planned for v0.1.0 (see ROADMAP.md)."
        await press("/")
        expect(frame()).toContain(message)
        expect(frame()).not.toContain(width === 80 ? "1-9 Section" : "n New build")
        await advance(3999)
        expect(frame()).toContain(message)
        await advance(1)
        expect(frame()).not.toContain(message)
        await press("/", "ARROW_DOWN")
        expect(frame()).not.toContain(message)
        expect(frame()).toContain(width === 80 ? "1-9 Section" : "n New build")
      },
      width,
    )
  })
}

test("release notes can change the picked commits, store count and language", async () => {
  const deck = demoDeck()
  const notes = deck.releaseNotes
  if (!notes) throw new Error("Missing demo release notes")
  const picked = new Set(
    notes.commits
      .filter(pickedByDefault)
      .slice(1)
      .map((commit) => commit.sha),
  )
  const count = storeLength(storeText(notes.commits, picked))
  await withDeck({ deck, initialSection: "submit" }, async ({ press, frame }) => {
    await press("w")
    expect(frame()).toContain(`${storeLength(notes.text)} / 500`)
    await press(" ")
    expect(frame()).toContain(`${count} / 500`)
    expect(frame()).not.toContain("• New tide chart on the home screen")
    await press("j", "k", " ", "l")
    expect(frame()).toContain("• New tide chart on the home screen")
    expect(frame()).toContain("Store text · en-GB")
  })
})

test("failed build opens the stored full log, returns on escape and steps through errors", async () => {
  const deck = demoDeck()
  const logs = deck.logs[40] ?? []
  const firstLine = { n: 1, at: deck.now, stream: "out" as const, text: "First stored line" }
  await withDeck({ deck, readBuildLog: () => [firstLine, ...logs] }, async ({ press, frame, background }) => {
    await press("ARROW_DOWN", "ARROW_DOWN", "RETURN")
    expect(frame()).toContain("Build #40 · failed")
    await press("n")
    expect(background("FAILURE: Build failed")).toEqual(RGBA.fromHex(color.errWash).toInts())
    await press("N")
    expect(background("Unsupported class file")).toEqual(RGBA.fromHex(color.errWash).toInts())
    await press("l")
    expect(frame()).toContain("Build #40")
    expect(frame()).not.toContain("Build #40 · failed")
    expect(frame()).toContain("First stored line")
    await press("ESCAPE")
    expect(frame()).toContain("Build #40 · failed")
  })
})

test("agent permissions cycle while keeping human approval and credential limits", async () => {
  await withDeck({ initialSection: "agents" }, async ({ press, frame }) => {
    await press("TAB", "e")
    expect(frame()).toContain("Read builds, logs, devices: ask (demo)")
    await press("RETURN")
    expect(frame()).toContain("Read builds, logs, devices: never (demo)")
    await press("e")
    expect(frame()).toContain("Read builds, logs, devices: always (demo)")
    await press("ARROW_DOWN", "ARROW_DOWN", "e")
    expect(frame()).toContain("Publish to production: never (demo)")
    await press("RETURN")
    expect(frame()).toContain("Publish to production: ask (demo)")
    await press("ARROW_DOWN", "ARROW_DOWN", "e")
    expect(frame()).toContain("Submit to the stores: never (demo)")
    await press("RETURN")
    expect(frame()).toContain("Submit to the stores: ask (demo)")
    await press("ARROW_DOWN", "e")
    expect(frame()).toContain("Agents cannot read or export credentials")
    expect(frame()).toMatch(/Read or export credentials +never/)
  })
})

test("agent revocation needs two consecutive presses within four seconds", async () => {
  await withDeck({ initialSection: "agents" }, async ({ press, frame, advance }) => {
    await press("x")
    expect(frame()).toContain("Press x again to revoke claude-code's token")
    expect(frame()).toContain("Agents (3)")
    await advance(4000)
    await press("x")
    expect(frame()).toContain("Agents (3)")
    await press("x")
    expect(frame()).toContain("Revoked claude-code's token (demo)")
    expect(frame()).toContain("Agents (2)")
    expect(frame()).not.toContain("claude-code · what it may do")
  })
})

test("Env reveals the selected secret for ten seconds", async () => {
  await withDeck({ initialSection: "env" }, async ({ press, frame, advance }) => {
    await press("ARROW_DOWN", "ARROW_DOWN")
    expect(frame()).not.toContain("demo-3f9a")
    await press("v")
    expect(frame()).toContain("demo-3f9a")
    expect(frame()).toContain("Value revealed for 10 seconds")
    await advance(9999)
    expect(frame()).toContain("demo-3f9a")
    await advance(1)
    expect(frame()).not.toContain("demo-3f9a")
    expect(frame()).toContain("••••••••••••3f9a")
  })
})

test("starting a real build reports the exact planned-action wording", async () => {
  await withDeck({ deck: { ...demoDeck(), demo: false } }, async ({ press, frame }) => {
    await press("n", "RETURN")
    expect(frame()).toContain("Starting builds isn't available yet: it's planned for v0.1.0 (see ROADMAP.md).")
    expect(frame()).toContain("New build")
  })
})

test("demo rollout changes apply to the selected update channel and Play submission", async () => {
  await withDeck({ initialSection: "updates" }, async ({ press, frame }) => {
    await press("%")
    expect(frame()).toContain("Set production rollout to 50% (demo)")
    await press("2", "t")
    expect(frame()).toContain("Google Play · alpha")
    await press("%")
    expect(frame()).toContain("Google Play · alpha 10%")
  })
})

test("editing a real config passes its project path and reloads the deck", async () => {
  const deck = { ...demoDeck(), demo: false }
  const edited: string[] = []
  await withDeck(
    {
      deck,
      initialSection: "config",
      async openEditor(path) {
        edited.push(path)
      },
      async onReload() {
        return { ...deck, config: [{ key: "reloaded", value: "yes", source: "shipdeck.json" }] }
      },
    },
    async ({ press, frame }) => {
      await press("e")
      expect(edited).toEqual([`${deck.project.root}/shipdeck.json`])
      expect(frame()).toContain("Closed editor for shipdeck.json")
      expect(frame()).toContain("reloaded")
    },
  )
})

test("a demo build can be started, canceled and retried without mutating the supplied deck", async () => {
  const deck = demoDeck()
  await withDeck({ deck }, async ({ frame, press }) => {
    await press("n", "RETURN")
    expect(frame()).toContain("Builds (7)")
    expect(frame()).toContain("Started #43 (ios) (demo)")
    await press("RETURN", "f")
    expect(frame()).toContain("Stopped following")
    await press("f")
    expect(frame()).toContain("Following the log")
    await press("c")
    expect(frame()).toContain("Canceled build #43 (demo)")
    await press("ESCAPE", "r")
    expect(frame()).toContain("Queued build #44 (demo)")
  })
  expect(deck.builds).toHaveLength(6)
})

test("following a real build tails new lines and pausing holds the last view", async () => {
  const deck = { ...demoDeck(), demo: false }
  let line = { n: 101, at: deck.now, stream: "out" as const, text: "Live line one" }
  await withDeck({ deck, readBuildLog: () => [line] }, async ({ frame, press, advance }) => {
    await press("RETURN")
    await advance(1_000)
    expect(frame()).toContain("Live line one")
    await press("f")
    line = { ...line, n: 102, text: "Live line two" }
    await advance(1_000)
    expect(frame()).toContain("Live line one")
    expect(frame()).not.toContain("Live line two")
    await press("f")
    await advance(1_000)
    expect(frame()).toContain("Live line two")
  })
})

test("long release notes keep the selected commit and the store count visible", async () => {
  const deck = demoDeck()
  const commits = Array.from({ length: 50 }, (_, index) => ({
    sha: String(index),
    text: `Change ${index}`,
    type: "feat",
    breaking: false,
  }))
  const text = storeText(commits, new Set(commits.map(({ sha }) => sha)))
  deck.releaseNotes = { commits, text, language: "en-US" }

  await withDeck({ deck, initialSection: "submit" }, async ({ press, frame }) => {
    await press("w", "k")
    expect(frame()).toMatch(/❯ \[x\] feat +Change 49/)
    expect(frame()).toContain(`${storeLength(text)} / 500`)
  })
})

test("a real local build starts from the picker, polls logs, cancels, and retries the same profile", async () => {
  const deck = { ...demoDeck(), demo: false, builds: [], logs: {} }
  const sample = demoDeck().builds[0]
  if (!sample) throw new Error("Missing build fixture")
  const choices: { platform: string; profile: string }[] = []
  const first = { ...sample, id: 100, os: "android" as const, runner: "local", progress: 0 }
  let current = first
  await withDeck(
    {
      deck,
      async onStartBuild(choice) {
        choices.push(choice)
        return [current]
      },
      async onReload() {
        return {
          ...deck,
          builds: [current],
          logs: {
            [current.id]: [{ at: deck.now, stream: "out", text: "Live Gradle output" }],
          },
        }
      },
      onCancelBuild(id) {
        expect(id).toBe(first.id)
        current = { ...current, state: "canceled" }
        return true
      },
    },
    async ({ frame, press, advance }) => {
      await press("n", "ARROW_LEFT", "ARROW_UP", "RETURN")
      expect(frame()).toContain("Started #100 (android)")
      expect(frame()).toContain("Builds (1)")
      await press("RETURN")
      current = { ...current, progress: 50 }
      await advance(1_000)
      expect(frame()).toContain("50%")
      expect(frame()).toContain("Live Gradle output")
      await press("c")
      expect(frame()).toContain("Canceled build #100")
      await advance(1_000)
      await press("ESCAPE")
      expect(frame()).toContain("canceled")
      current = { ...first, id: 101 }
      await press("r")
      expect(frame()).toContain("Started #101 (android)")
      expect(choices.map(({ platform, profile }) => ({ platform, profile }))).toEqual([
        { platform: "android", profile: first.profile },
        { platform: first.os, profile: first.profile },
      ])
    },
  )
})

test("real Env actions edit, reveal temporarily, pull and delete through App props", async () => {
  const deck = demoDeck()
  deck.demo = false
  deck.env = [
    {
      name: "TOKEN",
      values: { production: null },
      secret: true,
      secretProfiles: ["production"],
    },
  ]
  const calls: unknown[][] = []
  const updated = { ...deck, env: [] }
  await withDeck(
    {
      deck,
      initialSection: "env",
      onSetEnv: async (...args) => {
        calls.push(["set", ...args])
      },
      onDeleteEnv: async (...args) => {
        calls.push(["delete", ...args])
      },
      onPullEnv: async (...args) => {
        calls.push(["pull", ...args])
        return ".env.production"
      },
      onRevealEnv: async (...args) => {
        calls.push(["reveal", ...args])
        return "fixture-secret"
      },
      onReload: async () => (calls.at(-1)?.[0] === "delete" ? updated : deck),
    },
    async ({ press, frame, advance }) => {
      expect(frame()).toContain("••••••••••••")
      await press("v")
      expect(frame()).toContain("fixture-secret")
      await advance(10_000)
      expect(frame()).not.toContain("fixture-secret")
      await press("RETURN", "n", "e", "w")
      expect(frame()).not.toContain("new")
      await press("RETURN")
      await press("a", "N", "E", "W", "_", "K", "E", "Y", "RETURN", "TAB", "x", "RETURN")
      await press("a", "X", "ESCAPE", "p", "x")
      expect(frame()).toContain("Deleted TOKEN from production")
      expect(frame()).not.toContain("••••••••••••")
    },
  )
  expect(calls).toEqual([
    ["reveal", "production", "TOKEN"],
    ["set", "production", "TOKEN", "new", true],
    ["set", "production", "NEW_KEY", "x", true],
    ["pull", "production"],
    ["delete", "production", "TOKEN"],
  ])
})

test("real Updates opens the guard result and persists publish, rollout, and rollback through props", async () => {
  const deck = demoDeck()
  deck.demo = false
  const blocked = deck.pendingPublish
  const update = deck.updates[0]
  if (!blocked || !update) throw new Error("Incomplete update fixture")
  const realBlock = { ...blocked, baselineBuildNumber: 9876 }
  const calls: unknown[][] = []
  await withDeck(
    {
      deck,
      initialSection: "updates",
      onPublishUpdate: async (channel) => {
        calls.push(["publish", channel])
        return calls.length === 1 ? { blocked: realBlock } : { update }
      },
      onUpdateRollout: async (...args) => {
        calls.push(["rollout", ...args])
      },
      onRollbackUpdate: async (channel) => {
        calls.push(["rollback", channel])
        return update
      },
      onReload: async () => deck,
    },
    async ({ press, frame }) => {
      await press("p")
      expect(frame()).toContain("since build 9876")
      await press("ESCAPE", "p")
      expect(frame()).toContain("Published to production")
      await press("%")
      expect(frame()).toContain("Set production rollout to 50%")
      await press("b")
      expect(frame()).toContain("Rolled back production")
    },
  )
  expect(calls).toEqual([
    ["publish", "production"],
    ["publish", "production"],
    ["rollout", "production", 50],
    ["rollback", "production"],
  ])
})

test("real Submit waits for confirmation and records the human actor", async () => {
  const source = demoDeck()
  const original = source.builds[0]
  if (!original) throw new Error("Missing demo build")
  const build = { ...original, id: 501, os: "android", artifact: "/tmp/test.aab", state: "ok" } as const
  const approvals: unknown[] = []
  await withDeck(
    {
      deck: { ...source, demo: false, builds: [build], submissions: [] },
      initialSection: "submit",
      onSubmitBuild: async (entry, target, track, rollout, actor) => {
        approvals.push([entry.id, target, track, rollout, actor])
        return {
          id: 1,
          buildId: entry.id,
          store: target,
          track,
          rolloutPercent: rollout,
          state: "ok",
          label: "uploaded",
          createdAt: source.now,
          by: actor,
        }
      },
    },
    async ({ press, frame }) => {
      await press("n")
      expect(frame()).toContain("Build #501")
      expect(approvals).toHaveLength(0)
      await press("ESCAPE")
      expect(approvals).toHaveLength(0)
      await press("n", "t", "RETURN")
      expect(approvals).toEqual([[501, "play", "alpha", undefined, { kind: "human", name: "you" }]])
      expect(frame()).toContain("uploaded")
    },
  )
})

test("real Devices loads asynchronously and registers through its one-line prompt", async () => {
  const source = demoDeck()
  const loading = Promise.withResolvers<import("../src/core/model").Device[]>()
  const registrations: string[][] = []
  await withDeck(
    {
      deck: { ...source, demo: false, devices: [], deviceInventory: undefined },
      initialSection: "devices",
      onLoadDevices: () => loading.promise,
      onAddDevice: async (name, udid) => {
        registrations.push([name, udid])
        return [
          {
            id: "new",
            os: "ios",
            name,
            udid,
            model: "",
            owner: "",
            registered: true,
            inProfile: false,
            inProfileKnown: false,
          },
        ]
      },
    },
    async ({ press, frame }) => {
      expect(frame()).toContain("Devices (0)")
      loading.resolve([])
      await press("a")
      expect(frame()).toContain("Name | UDID")
      await press("P", "h", "o", "n", "e", "|", "1", "2", "3", "RETURN")
      expect(registrations).toEqual([["Phone", "123"]])
      expect(frame()).toContain("Phone · 123")
    },
  )
})

test("y on a real agent request records the person's approval", async () => {
  const base = demoDeck()
  const deck = { ...base, demo: false }
  const calls: [string, string][] = []
  const first = base.approvals[0]
  if (!first) throw new Error("demo deck has an approval")
  await withDeck(
    {
      deck,
      initialSection: "agents",
      onResolveApproval: (id, decision) => {
        calls.push([id, decision])
        return true
      },
      onLoadApprovals: () => base.approvals.map((a) => (a.id === first.id ? { ...a, status: "approved" as const } : a)),
    },
    async ({ press, frame }) => {
      await press("y")
      expect(calls).toEqual([[first.id, "approved"]])
      expect(frame()).toContain("Approved request")
    },
  )
})
