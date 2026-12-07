import type { ReactNode } from "react"
import { demoDeck } from "../src/core/demo"
import { parseSubject } from "../src/core/releasenotes"
import { App } from "../src/tui/app/App"
import { Shell } from "../src/tui/app/Shell"
import {
  Actor,
  KeyHint,
  KeyHints,
  NavItem,
  Notice,
  Option,
  Pane,
  Platform,
  Progress,
  Rule,
  Status,
  Wordmark,
} from "../src/tui/components"
import { paneInnerWidth } from "../src/tui/format"
import { BuildFailedScreen, buildFailedHints, lastGoodBuild } from "../src/tui/screens/BuildFailed"
import { BuildLogScreen, buildLogHints } from "../src/tui/screens/BuildLog"
import { BuildsScreen, buildsHints } from "../src/tui/screens/Builds"
import { ConfigScreen, configHints } from "../src/tui/screens/Config"
import { CredentialsScreen, credentialsHints } from "../src/tui/screens/Credentials"
import { DevicesScreen, devicesHints } from "../src/tui/screens/Devices"
import { EnvScreen, envHints } from "../src/tui/screens/Env"
import { NewBuildScreen, newBuildHints } from "../src/tui/screens/NewBuild"
import { initialNewBuild } from "../src/tui/screens/newBuildState"
import { ReleaseNotesScreen, releaseNotesHints } from "../src/tui/screens/ReleaseNotes"
import { RunnersScreen, runnersHints } from "../src/tui/screens/Runners"
import { color } from "../src/tui/theme"

function preview(width: number, height: number, content: ReactNode) {
  return {
    width,
    height,
    node: () => (
      <box width="100%" height="100%" padding={1} flexDirection="column" backgroundColor={color.ground}>
        {content}
      </box>
    ),
  }
}

const designCounts = { builds: 1, submit: 2, agents: 3, runners: 2 }

export const previews: Record<string, { width: number; height: number; node: () => ReactNode }> = {
  wordmark: {
    width: 44,
    height: 6,
    node: () => (
      <box padding={1} backgroundColor={color.ground}>
        <Wordmark />
      </box>
    ),
  },
  navitem: preview(
    24,
    5,
    <>
      <NavItem label="Builds" count={1} active />
      <NavItem label="Updates" count={0} />
      <NavItem label="Settings" />
    </>,
  ),
  pane: preview(
    32,
    9,
    <box flexDirection="column" gap={1}>
      <Pane title="Builds (6)" focused>
        <text fg={color.ink}>Production build</text>
      </Pane>
      <Pane title="Updates">
        <text fg={color.ink}>All channels up to date</text>
      </Pane>
    </box>,
  ),
  keyhint: preview(18, 3, <KeyHint keyName="↵" label="open" />),
  keyhints: preview(
    32,
    3,
    <KeyHints
      hints={[
        ["↵", "open"],
        ["↑↓", "move"],
        ["q", "quit"],
      ]}
    />,
  ),
  status: preview(
    26,
    7,
    <>
      <Status state="ok" label="published" />
      <Status state="running" label="building" />
      <Status state="failed" label="gradle error" />
      <Status state="queued" label="waiting for runner" />
      <Status state="canceled" label="canceled" />
    </>,
  ),
  platform: preview(
    12,
    4,
    <>
      <Platform os="ios" />
      <Platform os="android" />
    </>,
  ),
  progress: preview(
    26,
    5,
    <>
      <Progress width={24} percent={0} />
      <Progress width={24} percent={62} />
      <Progress width={24} percent={100} />
    </>,
  ),
  option: preview(
    34,
    5,
    <>
      <Option label="production" hint="App stores" selected />
      <Option label="preview" hint="Internal builds" />
      <Option label="development" />
    </>,
  ),
  notice: preview(
    38,
    12,
    <box flexDirection="column" gap={1}>
      <Notice
        tone="error"
        title="Build failed"
        body={"Gradle exited with code 1.\nSee the build logs for details."}
        actions={[
          ["r", "retry"],
          ["l", "logs"],
        ]}
      />
      <Notice tone="warn" title="Credentials expire soon" body="Renew before the next release." />
      <Notice tone="info" title="Build queued" body="Waiting for an available runner." />
    </box>,
  ),
  actor: preview(
    24,
    5,
    <>
      <Actor kind="agent" name="release agent" />
      <Actor kind="ci" name="GitHub Actions" />
      <Actor kind="human" name="Khalid" />
    </>,
  ),
  rule: preview(32, 3, <Rule />),
  builds: {
    width: 112,
    height: 26,
    node: () => (
      <Shell section="builds" counts={{ builds: 1, agents: 3, runners: 2 }} hints={buildsHints}>
        <BuildsScreen deck={demoDeck()} selected={0} cols={112} />
      </Shell>
    ),
  },
  compact: {
    width: 80,
    height: 20,
    node: () => <App deck={demoDeck()} />,
  },
  buildlog: {
    width: 112,
    height: 28,
    node: () => {
      const deck = demoDeck()
      const build = deck.builds[0]
      if (!build) throw new Error("demo deck has no builds")
      return (
        <Shell section="builds" counts={{ builds: 1, agents: 3, runners: 2 }} hints={buildLogHints}>
          <BuildLogScreen build={build} log={deck.logs[42] ?? []} now={deck.now} width={paneInnerWidth(112)} />
        </Shell>
      )
    },
  },
  newbuild: {
    width: 112,
    height: 28,
    node: () => {
      const deck = demoDeck()
      const state = { ...initialNewBuild(deck), after: "submit" }
      return (
        <Shell section="builds" counts={{ builds: 1, agents: 3, runners: 2 }} hints={newBuildHints}>
          <NewBuildScreen deck={deck} state={state} width={paneInnerWidth(112)} />
        </Shell>
      )
    },
  },
  failed: {
    width: 112,
    height: 30,
    node: () => {
      const deck = demoDeck()
      const build = deck.builds.find((b) => b.id === 40)
      if (!build) throw new Error("demo deck has no build #40")
      return (
        <Shell
          section="builds"
          counts={{ builds: 1, agents: 3, runners: 2 }}
          hints={buildFailedHints(lastGoodBuild(build, deck.builds))}
        >
          <BuildFailedScreen build={build} log={deck.logs[40] ?? []} width={paneInnerWidth(112)} />
        </Shell>
      )
    },
  },
  runners: {
    width: 112,
    height: 26,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="runners" counts={{ builds: 1, agents: 3, runners: 2 }} hints={runnersHints}>
          <RunnersScreen
            runners={deck.runners}
            builds={deck.builds}
            selected={0}
            width={paneInnerWidth(112)}
            now={deck.now}
          />
        </Shell>
      )
    },
  },
  credentials: {
    width: 112,
    height: 26,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="credentials" counts={{ ...designCounts, credentials: "!" }} hints={credentialsHints}>
          <CredentialsScreen credentials={deck.credentials} selected={0} width={paneInnerWidth(112)} now={deck.now} />
        </Shell>
      )
    },
  },
  devices: {
    width: 112,
    height: 22,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="devices" counts={{ ...designCounts, devices: 8 }} hints={devicesHints}>
          <DevicesScreen
            devices={deck.devices}
            inventory={deck.deviceInventory}
            selected={0}
            width={paneInnerWidth(112)}
          />
        </Shell>
      )
    },
  },
  config: {
    width: 112,
    height: 31,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="config" counts={{ ...designCounts, devices: 8 }} hints={configHints}>
          <ConfigScreen config={deck.config} selected={1} width={paneInnerWidth(112)} />
        </Shell>
      )
    },
  },
  env: {
    width: 112,
    height: 26,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="env" counts={{ ...designCounts, env: 9, devices: 8 }} hints={envHints}>
          <EnvScreen
            env={deck.env}
            profiles={deck.profiles}
            profile="production"
            selected={0}
            width={paneInnerWidth(112)}
          />
        </Shell>
      )
    },
  },
  releasenotes: {
    width: 112,
    height: 30,
    node: () => {
      const commits = [
        "feat: New tide chart on the home screen",
        "feat: Save favourite harbours offline",
        "fix: Checkout total no longer rounds down",
        "fix: Deep links from email open the right booking",
        "chore: bump react-native-maps to 1.22",
        "ci: cache pods between runs",
      ].map((s, i) => parseSubject(`c${i}`, s))
      const text =
        "• New tide chart on the home screen\n• Save favourite harbours to use offline\n• Fixed checkout totals and deep links from email"
      return (
        <Shell
          section="submit"
          counts={{ builds: 1, submit: 2, devices: 8, agents: 3, runners: 2 }}
          hints={releaseNotesHints}
        >
          <ReleaseNotesScreen
            version="2.4.0"
            since="v2.3.2"
            commits={commits}
            picked={new Set(["c0", "c1", "c2", "c3"])}
            selected={0}
            text={text}
            language="en-US"
            width={paneInnerWidth(112)}
          />
        </Shell>
      )
    },
  },
}
