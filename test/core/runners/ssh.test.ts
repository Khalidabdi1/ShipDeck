import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createSshBuildSpawn, probeSshRunner, quotePosix, syncSshProject } from "../../../src/core/runners/ssh"

const runner = { id: "mac", host: "mac.example", user: "build", port: 2222, path: "workspace/project" }
const sshPrefix = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-p", "2222", "build@mac.example"]

function output(text = "") {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (text) controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })
}

test("POSIX quoting round-trips shell characters, newlines, and empty arguments", async () => {
  const args = [
    "",
    "two words",
    'single\' and "double"',
    "line\nbreak",
    "$HOME; `printf wrong`",
    "$(printf wrong)",
    "*?[]",
    "-flag",
  ]
  const cmd = ["sh", "-c", `printf '%s\\0' ${args.map(quotePosix).join(" ")}`]
  const child = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 1000 })
  expect((await new Response(child.stdout).text()).split("\0")).toEqual([...args, ""])
  expect(await child.exited).toBe(0)
  expect(() => quotePosix("foo\0bar")).toThrow("NUL")
})

test("probe and sync use non-interactive SSH with separate options and rsync exclusions", async () => {
  const args: string[][] = []
  const spawn: NonNullable<Parameters<typeof probeSshRunner>[1]> = (argv, options) => {
    args.push(argv)
    expect(options.stdin).toBe("ignore")
    expect(options.timeout).toBeGreaterThan(0)
    return {
      stdout: output("os=Darwin\nosVersion=15.3\ncores=10\nxcode=16.2\njdk=17.0.2\nnode=22.1.0\n"),
      stderr: output(),
      exited: Promise.resolve(0),
      kill() {},
    }
  }
  expect(await probeSshRunner(runner, spawn)).toMatchObject({
    os: "macos",
    osVersion: "15.3",
    cores: 10,
    xcode: "16.2",
    jdk: "17.0.2",
    node: "22.1.0",
    online: true,
  })
  expect(args[0]?.slice(0, -1)).toEqual(sshPrefix)
  expect(args[0]?.at(-1)).toContain("uname -s")
  await syncSshProject(process.cwd(), runner, spawn)
  expect(args[1]).toEqual([...sshPrefix, "mkdir -p -- 'workspace/project'"])
  expect(args[2]?.slice(0, 13)).toEqual([
    "rsync",
    "-az",
    "-e",
    "ssh -o BatchMode=yes -o ConnectTimeout=10 -p 2222",
    "--delete",
    "--exclude",
    "node_modules",
    "--exclude",
    ".shipdeck",
    "--exclude",
    "ios/build",
    "--exclude",
    "android/build",
  ])
  expect(args[2]?.slice(-3)).toEqual(["--", "./", "build@mac.example:workspace/project/"])
  await expect(syncSshProject(process.cwd(), { ...runner, path: "../" }, spawn)).rejects.toThrow("dedicated")
  await expect(syncSshProject(process.cwd(), { ...runner, path: "./" }, spawn)).rejects.toThrow("dedicated")
  await expect(syncSshProject(process.cwd(), { ...runner, host: "-oProxyCommand=bad" }, spawn)).rejects.toThrow("host")
})

test("runner streams both outputs and copies a planned artifact back to its per-build directory", async () => {
  const root = mkdtempSync(join(tmpdir(), "shipdeck-ssh-test-"))
  const args: string[][] = []
  const tricky = "path with 'quote'; $(printf wrong)"
  const spawn: NonNullable<Parameters<typeof probeSshRunner>[1]> = (argv) => {
    args.push(argv)
    return { stdout: output("out\n"), stderr: output("err\n"), exited: Promise.resolve(0), kill() {} }
  }
  try {
    const remote = createSshBuildSpawn(
      root,
      { ...runner, path: tricky },
      { spawn, artifactDir: join(root, "artifact") },
    )
    const child = remote.spawnStep({
      name: "Gradle",
      cwd: join(root, "android"),
      argv: [join(root, "android", "gradlew"), tricky],
      timeoutMs: 1000,
      artifactGlob: join(root, "android", "app", "build", "*.aab"),
    })
    const [stdout, stderr, status] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(stdout).toBe("out\n".repeat(4))
    expect(stderr).toBe("err\n".repeat(4))
    expect(status).toBe(0)
    expect(args[1]?.[args[1].indexOf("--rsync-path") + 1]).toContain(quotePosix(tricky).slice(0, -1))
    expect(args[2]?.at(-1)).toContain(quotePosix(tricky))
    expect(args[2]?.at(-1)).toContain("\"$work\"/'android/gradlew'")
    expect(args[3]?.slice(-2)).toEqual(["build@mac.example:./", `${join(root, "artifact")}/`])
    expect(args[3]).toContain("/*.aab")
    await remote.dispose()
    expect(args[4]?.at(-1)).toContain("rm -rf --")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("cancel stops the SSH client and signals the remote process tree without pulling artifacts", async () => {
  const calls: string[][] = []
  const signals: string[] = []
  const executing = Promise.withResolvers<void>()
  const exit = Promise.withResolvers<number>()
  const spawn: NonNullable<Parameters<typeof probeSshRunner>[1]> = (argv) => {
    calls.push(argv)
    const isStep = argv.at(-1)?.includes("child=$!")
    if (isStep) executing.resolve()
    return {
      stdout: output(),
      stderr: output(),
      exited: isStep ? exit.promise : Promise.resolve(0),
      kill(signal) {
        signals.push(signal)
        exit.resolve(143)
      },
    }
  }
  const remote = createSshBuildSpawn(process.cwd(), runner, { spawn })
  const child = remote.spawnStep({
    name: "Build",
    cwd: process.cwd(),
    argv: ["sleep", "120"],
    timeoutMs: 10_000,
    artifactGlob: join(process.cwd(), "*.app"),
  })
  const result = Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  await executing.promise
  child.kill("SIGTERM")
  expect((await result)[2]).toBe(143)
  expect(signals).toEqual(["SIGTERM"])
  expect(calls[2]?.at(-1)).toContain('ditto -c -k --keepParent "$app" "$app.zip"')
  expect(
    remote.artifactGlob({
      name: "Build",
      cwd: process.cwd(),
      argv: [],
      timeoutMs: 1000,
      artifactGlob: join(process.cwd(), "*.app"),
    }),
  ).toBe(join(process.cwd(), "*.app.zip"))
  expect(calls[3]?.at(-1)).toContain("ps -axo pid=,ppid=")
  expect(calls).toHaveLength(4)
})
