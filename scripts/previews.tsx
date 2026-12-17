import type { ReactNode } from "react"
import { demoDeck, demoExactDeck, demoSwiftDeck } from "../src/core/demo"
import { pickedByDefault } from "../src/core/releasenotes"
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
import { AgentSessionScreen, agentSessionHints } from "../src/tui/screens/AgentSession"
import { AgentsScreen, agentsHints } from "../src/tui/screens/Agents"
import { BuildFailedScreen, buildFailedHints, lastGoodBuild } from "../src/tui/screens/BuildFailed"
import { BuildLogScreen, buildLogHints } from "../src/tui/screens/BuildLog"
import { BuildsScreen, buildsHints } from "../src/tui/screens/Builds"
import { ConfigScreen, configHints } from "../src/tui/screens/Config"
import { CredentialsScreen, credentialsHints } from "../src/tui/screens/Credentials"
import { DevicesScreen, devicesHints } from "../src/tui/screens/Devices"
import { EnvScreen, envHints } from "../src/tui/screens/Env"
import { FirstRunScreen, firstRunHints } from "../src/tui/screens/FirstRun"
import { FrameworkStatesScreen } from "../src/tui/screens/FrameworkStates"
import { KeysOverlay, keysOverlayHints } from "../src/tui/screens/KeysOverlay"
import { NewBuildScreen, newBuildHints } from "../src/tui/screens/NewBuild"
import { initialNewBuild } from "../src/tui/screens/newBuildState"
import { ProblemStatesScreen, problemStatesHints } from "../src/tui/screens/ProblemStates"
import { PublishBlockedScreen, publishBlockedHints } from "../src/tui/screens/PublishBlocked"
import { ReleaseNotesScreen, releaseNotesHints } from "../src/tui/screens/ReleaseNotes"
import { RunnersScreen, runnersHints } from "../src/tui/screens/Runners"
import { SubmitScreen, submitHints } from "../src/tui/screens/Submit"
import { UpdatesScreen, updatesHints } from "../src/tui/screens/Updates"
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
  "builds-exact": {
    width: 112,
    height: 26,
    node: () => (
      <Shell section="builds" counts={{ builds: 4, agents: 1, runners: 1 }} hints={buildsHints}>
        <BuildsScreen deck={demoExactDeck()} selected={0} cols={112} />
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
  "newbuild-swift": {
    width: 112,
    height: 30,
    node: () => {
      const deck = demoSwiftDeck()
      const state = { ...initialNewBuild(deck), after: "submit" }
      return (
        <Shell section="builds" counts={{ builds: 2, runners: 1 }} hints={newBuildHints}>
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
  agents: {
    width: 112,
    height: 29,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="agents" counts={{ ...designCounts, devices: 8 }} hints={agentsHints}>
          <AgentsScreen agents={deck.agents} approvals={deck.approvals} selected={0} width={paneInnerWidth(112)} />
        </Shell>
      )
    },
  },
  "agent-session": {
    width: 112,
    height: 29,
    node: () => {
      const deck = demoDeck()
      const agent = deck.agents[0]
      const session = deck.sessions[0]
      const build = deck.builds.find((entry) => entry.sessionId === session?.id)
      const runner = deck.runners.find((entry) => entry.id === build?.runner)
      if (!agent || !session || !build) throw new Error("demo deck has no agent session")
      return (
        <Shell section="agents" counts={{ ...designCounts, devices: 8 }} hints={agentSessionHints}>
          <AgentSessionScreen
            agent={agent}
            session={session}
            build={build}
            runner={runner}
            approval={deck.approvals[0]}
            width={paneInnerWidth(112)}
          />
        </Shell>
      )
    },
  },
  "first-run": {
    width: 112,
    height: 26,
    node: () => (
      <Shell mode="setup" section="builds" counts={{}} hints={firstRunHints}>
        <FirstRunScreen deck={demoDeck()} selected={0} width={104} />
      </Shell>
    ),
  },
  "first-run-exact": {
    width: 112,
    height: 27,
    node: () => {
      const deck = demoExactDeck()
      deck.runners = deck.runners.map((r) => ({ ...r, exact: undefined }))
      return (
        <Shell mode="setup" section="builds" counts={{}} hints={firstRunHints}>
          <FirstRunScreen deck={deck} selected={0} width={104} />
        </Shell>
      )
    },
  },
  "framework-states": {
    width: 112,
    height: 24,
    node: () => (
      <Shell mode="reference" section="builds" counts={{}} hints={[]}>
        <FrameworkStatesScreen width={104} />
      </Shell>
    ),
  },
  problems: {
    width: 112,
    height: 27,
    node: () => {
      const deck = demoDeck()
      const runner = deck.runners.find((entry) => entry.kind === "ssh")
      const key = deck.storeAccounts?.find((entry) => entry.os === "ios")
      return (
        <Shell mode="reference" section="builds" counts={{}} hints={problemStatesHints}>
          <ProblemStatesScreen
            width={104}
            runner={runner?.id ?? "linux-01"}
            elapsed="4m"
            buildId={43}
            keyLabel={key?.detail.replace(/^key /, "") ?? "7F2K…"}
          />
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
  submit: {
    width: 112,
    height: 30,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="submit" counts={designCounts} hints={submitHints}>
          <SubmitScreen
            submissions={deck.submissions}
            accounts={deck.storeAccounts ?? []}
            selected={0}
            width={paneInnerWidth(112)}
            now={deck.now}
          />
        </Shell>
      )
    },
  },
  updates: {
    width: 112,
    height: 23,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="updates" counts={designCounts} hints={updatesHints}>
          <UpdatesScreen
            channels={deck.channels}
            updates={deck.updates}
            selected={0}
            width={paneInnerWidth(112)}
            now={deck.now}
          />
        </Shell>
      )
    },
  },
  "publish-blocked": {
    width: 112,
    height: 29,
    node: () => {
      const { pendingPublish } = demoDeck()
      if (!pendingPublish) throw new Error("demo deck has no blocked publish")
      return (
        <Shell section="updates" counts={{ ...designCounts, devices: 8 }} hints={publishBlockedHints}>
          <PublishBlockedScreen publish={pendingPublish} width={paneInnerWidth(112)} />
        </Shell>
      )
    },
  },
  keys: {
    width: 112,
    height: 28,
    node: () => {
      const deck = demoDeck()
      return (
        <Shell section="builds" counts={designCounts} hints={keysOverlayHints} overlay={<KeysOverlay width={104} />}>
          <BuildsScreen deck={deck} selected={0} cols={112} />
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
      const deck = demoDeck()
      const notes = deck.releaseNotes
      if (!notes) throw new Error("demo deck has no release notes")
      return (
        <Shell
          section="submit"
          counts={{ builds: 1, submit: 2, devices: 8, agents: 3, runners: 2 }}
          hints={releaseNotesHints}
        >
          <ReleaseNotesScreen
            version={deck.project.version}
            since={notes.since}
            commits={notes.commits}
            picked={new Set(notes.commits.filter(pickedByDefault).map((commit) => commit.sha))}
            selected={0}
            text={notes.text}
            language={notes.language}
            width={paneInnerWidth(112)}
          />
        </Shell>
      )
    },
  },
}
