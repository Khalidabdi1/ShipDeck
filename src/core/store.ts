import { Database, type SQLQueryBindings } from "bun:sqlite"
import { mkdirSync } from "node:fs"
import { dirname } from "node:path"
import type {
  Agent,
  AgentSession,
  Approval,
  Build,
  Channel,
  LogLine,
  Os,
  SessionEvent,
  Submission,
  Update,
} from "./model"
import { dbPath } from "./paths"

const migrations = [
  `
  CREATE TABLE builds (
    id INTEGER PRIMARY KEY AUTOINCREMENT, os TEXT NOT NULL, profile TEXT NOT NULL, version TEXT NOT NULL,
    buildNumber INTEGER NOT NULL, state TEXT NOT NULL, progress REAL, runner TEXT NOT NULL, "by" TEXT NOT NULL,
    sessionId TEXT, "commit" TEXT NOT NULL, branch TEXT NOT NULL, createdAt INTEGER NOT NULL, finishedAt INTEGER,
    steps TEXT NOT NULL, artifact TEXT, cache TEXT, triage TEXT
  );
  CREATE INDEX builds_created ON builds(createdAt DESC, id DESC);
  CREATE TABLE build_logs (
    build_id INTEGER NOT NULL REFERENCES builds(id), seq INTEGER NOT NULL, at INTEGER NOT NULL,
    stream TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (build_id, seq)
  );
  CREATE TABLE submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, buildId INTEGER NOT NULL, store TEXT NOT NULL, track TEXT NOT NULL,
    state TEXT NOT NULL, label TEXT NOT NULL, createdAt INTEGER NOT NULL, "by" TEXT NOT NULL
  );
  CREATE TABLE channels (
    name TEXT PRIMARY KEY NOT NULL, branch TEXT NOT NULL, runtimeVersion TEXT NOT NULL,
    rolloutPercent REAL NOT NULL, updateId TEXT
  );
  CREATE TABLE updates (
    id TEXT PRIMARY KEY NOT NULL, channel TEXT NOT NULL, message TEXT NOT NULL, runtimeVersion TEXT NOT NULL,
    platforms TEXT NOT NULL, createdAt INTEGER NOT NULL, "by" TEXT NOT NULL, devices INTEGER NOT NULL,
    rolloutPercent REAL NOT NULL, fingerprint TEXT NOT NULL
  );
  CREATE TABLE update_fetches (
    update_id TEXT NOT NULL REFERENCES updates(id), device_id TEXT NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX update_fetches_device ON update_fetches(update_id, device_id);
  CREATE TABLE agents (
    id TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, via TEXT NOT NULL,
    lastAction TEXT NOT NULL, lastActionAt INTEGER NOT NULL, working INTEGER NOT NULL, paused INTEGER NOT NULL,
    permissions TEXT NOT NULL
  );
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY NOT NULL, agentId TEXT NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL,
    reason TEXT NOT NULL, createdAt INTEGER NOT NULL, sessionId TEXT
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY NOT NULL, agentId TEXT NOT NULL, startedBy TEXT NOT NULL, task TEXT NOT NULL,
    startedAt INTEGER NOT NULL
  );
  CREATE TABLE session_events (
    session_id TEXT NOT NULL REFERENCES sessions(id), seq INTEGER NOT NULL, at INTEGER NOT NULL,
    state TEXT NOT NULL, tool TEXT NOT NULL, text TEXT NOT NULL, note TEXT, PRIMARY KEY (session_id, seq)
  );
  `,
  "ALTER TABLE builds ADD COLUMN projectRoot TEXT",
  `
  CREATE TABLE agent_tokens (
    agentId TEXT PRIMARY KEY NOT NULL REFERENCES agents(id),
    hash TEXT NOT NULL UNIQUE
  );
  ALTER TABLE approvals ADD COLUMN expiresAt INTEGER;
  ALTER TABLE approvals ADD COLUMN status TEXT CHECK (status IN ('approved', 'denied', 'expired'));
  ALTER TABLE approvals ADD COLUMN approvedBy TEXT;
  `,
  `
  CREATE TABLE uncached_build_steps (
    projectRoot TEXT NOT NULL, os TEXT NOT NULL, step TEXT NOT NULL, durationMs INTEGER NOT NULL,
    PRIMARY KEY (projectRoot, os, step)
  );
  `,
  `
  ALTER TABLE builds ADD COLUMN xcodeVersion TEXT;
  ALTER TABLE submissions ADD COLUMN uploadId TEXT;
  `,
]

function migrate(db: Database): void {
  db.transaction(() => {
    const row = db.query<{ user_version: number }, []>("PRAGMA user_version").get()
    if (!row) throw new Error("Could not read the ShipDeck database version")
    const version = row.user_version
    if (version > migrations.length) throw new Error(`Unsupported ShipDeck database version ${version}`)
    for (const [index, migration] of migrations.entries()) {
      if (index < version) continue
      db.exec(migration)
      db.exec(`PRAGMA user_version = ${index + 1}`)
    }
  }).immediate()
}

type Session = Omit<AgentSession, "events">
type Column<T> = Extract<keyof T, string>
type StoredValue = string | number | null

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`
}

function decode<T>(row: Record<string, StoredValue>, json: readonly string[], booleans: readonly string[] = []): T {
  return Object.fromEntries(
    Object.entries(row).flatMap(([key, value]) => {
      if (value === null) return []
      if (booleans.includes(key)) return [[key, value === 1]]
      if (json.includes(key) && typeof value === "string") return [[key, JSON.parse(value)]]
      return [[key, value]]
    }),
  ) as T
}

function prepareTable<T, Key extends Column<T>>(
  db: Database,
  table: string,
  key: Key,
  columns: readonly Column<T>[],
  order: string,
  json: readonly Column<T>[] = [],
  booleans: readonly Column<T>[] = [],
) {
  const keys = [key, ...columns]
  const tableName = quote(table)
  const id = quote(key)
  const fields = keys.map(quote).join(", ")
  const placeholders = keys.map(() => "?").join(", ")
  const assignments = columns.map((column) => `${quote(column)} = ?`).join(", ")
  const insertRow = db.query<Record<string, StoredValue>, SQLQueryBindings[]>(
    `INSERT INTO ${tableName} (${fields}) VALUES (${placeholders}) RETURNING *`,
  )
  const listRows = db.query<Record<string, StoredValue>, [number]>(
    `SELECT * FROM ${tableName} ORDER BY ${order} LIMIT ?`,
  )
  const getRow = db.query<Record<string, StoredValue>, [SQLQueryBindings]>(`SELECT * FROM ${tableName} WHERE ${id} = ?`)
  const updateRow = db.query<Record<string, StoredValue>, SQLQueryBindings[]>(
    `UPDATE ${tableName} SET ${assignments} WHERE ${id} = ? RETURNING *`,
  )

  function encode(data: Partial<T>, column: Column<T>): StoredValue {
    const value = data[column]
    if (value == null) return null
    if (json.includes(column)) return JSON.stringify(value)
    if (typeof value === "boolean") return Number(value)
    if (typeof value === "string" || typeof value === "number") return value
    throw new Error(`Unsupported value for ${table}.${column}`)
  }

  const update = db.transaction((value: T[Key] & SQLQueryBindings, patch: Partial<Omit<T, Key>>): T | undefined => {
    const current = getRow.get(value)
    if (!current) return undefined
    const merged = { ...decode<T>(current, json, booleans), ...patch }
    const row = updateRow.get(...columns.map((column) => encode(merged, column)), value)
    if (row) return decode<T>(row, json, booleans)
  })

  return {
    insert(data: Partial<T>): T {
      const row = insertRow.get(...keys.map((column) => encode(data, column)))
      if (!row) throw new Error(`Could not insert row into ${table}`)
      return decode<T>(row, json, booleans)
    },
    list(limit = -1): T[] {
      return listRows.all(limit).map((row) => decode<T>(row, json, booleans))
    },
    update: update.immediate,
  }
}

/** The synchronous SQLite data access API. */
export interface Store {
  /** Apply related SQLite writes together after asynchronous work has completed. */
  transaction<T>(work: () => T): T
  /** Insert a build and assign its ID. */
  insertBuild(build: Omit<Build, "id">): Build
  /** Patch an existing build. Set optional fields to undefined to clear them. */
  updateBuild(id: number, patch: Partial<Omit<Build, "id">>): Build | undefined
  /** Most recent successful cache miss for this native build step. */
  uncachedStepDuration(projectRoot: string, os: Os, step: string): number | undefined
  recordUncachedStep(projectRoot: string, os: Os, step: string, durationMs: number): void
  /** List up to 50 builds by default, newest first. */
  listBuilds(limit?: number): Build[]
  /** Count running builds assigned to the runner, including those outside the recent history. */
  countRunningBuilds(runner: string): number
  /** Append one timestamped line and assign its per-build sequence number. */
  appendLog(buildId: number, stream: LogLine["stream"], text: string): LogLine
  /** Read log lines in sequence order, starting at the inclusive sequence number. */
  readLog(buildId: number, options?: { from?: number; limit?: number }): LogLine[]
  /** Read the latest lines in sequence order. */
  tailLog(buildId: number, limit?: number): LogLine[]
  /** Insert a submission and assign its ID. */
  insertSubmission(submission: Omit<Submission, "id">): Submission
  /** Patch an existing submission. */
  updateSubmission(id: number, patch: Partial<Omit<Submission, "id">>): Submission | undefined
  /** List submissions newest first. */
  listSubmissions(limit?: number): Submission[]
  /** Insert a channel by name. */
  insertChannel(channel: Channel): Channel
  /** Patch the channel with the given name. */
  updateChannel(name: string, patch: Partial<Omit<Channel, "name">>): Channel | undefined
  /** List channels by name. */
  listChannels(limit?: number): Channel[]
  /** Insert an update with its supplied ID. */
  insertUpdate(update: Update): Update
  /** Patch an existing update. */
  updateUpdate(id: string, patch: Partial<Omit<Update, "id">>): Update | undefined
  /** List updates newest first. */
  listUpdates(limit?: number): Update[]
  /** Record one fetch and refresh the update's distinct device count. */
  recordFetch(updateId: string, deviceId: string, at?: number): void
  /** Recompute, persist, and return the number of distinct devices that fetched an update. */
  updateDeviceCount(updateId: string): number
  /** Insert an agent with its supplied ID. */
  insertAgent(agent: Agent): Agent
  /** Patch an existing agent. */
  updateAgent(id: string, patch: Partial<Omit<Agent, "id">>): Agent | undefined
  /** List agents by most recent action. */
  listAgents(limit?: number): Agent[]
  /** Insert an approval with its supplied ID. */
  insertApproval(approval: Approval): Approval
  /** Patch an existing approval. */
  updateApproval(id: string, patch: Partial<Omit<Approval, "id">>): Approval | undefined
  /** List approvals newest first. */
  listApprovals(limit?: number): Approval[]
  /** Insert a session and its initial events. */
  insertSession(session: AgentSession): AgentSession
  /** Patch a session, replacing its events if supplied. */
  updateSession(id: string, patch: Partial<Omit<AgentSession, "id">>): AgentSession | undefined
  /** List sessions newest first, including their events in insertion order. */
  listSessions(limit?: number): AgentSession[]
  /** Append an event to the given session. */
  appendSessionEvent(sessionId: string, event: SessionEvent): void
  /** Release the database and its prepared statements. */
  close(): void
  getBuild(id: number): Build | undefined
  getAgent(id: string): Agent | undefined
  putAgentToken(agentId: string, hash: string): void
  listAgentTokens(): { agentId: string; hash: string }[]
  removeAgentToken(agentId: string): boolean
  getApproval(id: string): Approval | undefined
  /** Decide once, before the request expires. Only the operator-facing UI should supply an actor. */
  resolveApproval(id: string, decision: "approved" | "denied", by: ApprovalActor): boolean
  expireApproval(id: string): void
}

type ApprovalActor = { kind: "human"; name: string }

/** Open a ShipDeck SQLite database and apply pending migrations. */
export function openStore(path = dbPath()): Store {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true })
  const db = new Database(path, { create: true, strict: true })
  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000")
    migrate(db)
    return prepareStore(db)
  } catch (error) {
    db.close()
    throw error
  }
}

function prepareStore(db: Database): Store {
  const builds = prepareTable<Build, "id">(
    db,
    "builds",
    "id",
    [
      "os",
      "profile",
      "version",
      "buildNumber",
      "projectRoot",
      "state",
      "progress",
      "runner",
      "by",
      "sessionId",
      "commit",
      "branch",
      "createdAt",
      "finishedAt",
      "steps",
      "artifact",
      "xcodeVersion",
      "cache",
      "triage",
    ],
    "createdAt DESC, id DESC",
    ["by", "steps", "cache", "triage"],
  )
  const submissions = prepareTable<Submission, "id">(
    db,
    "submissions",
    "id",
    ["buildId", "store", "track", "state", "label", "createdAt", "by", "uploadId"],
    "createdAt DESC, id DESC",
    ["by"],
  )
  const channels = prepareTable<Channel, "name">(
    db,
    "channels",
    "name",
    ["branch", "runtimeVersion", "rolloutPercent", "updateId"],
    "name",
  )
  const updates = prepareTable<Update, "id">(
    db,
    "updates",
    "id",
    [
      "channel",
      "message",
      "runtimeVersion",
      "platforms",
      "createdAt",
      "by",
      "devices",
      "rolloutPercent",
      "fingerprint",
    ],
    "createdAt DESC, id",
    ["by", "platforms"],
  )
  const agents = prepareTable<Agent, "id">(
    db,
    "agents",
    "id",
    ["kind", "name", "via", "lastAction", "lastActionAt", "working", "paused", "permissions"],
    "lastActionAt DESC, id",
    ["permissions"],
    ["working", "paused"],
  )
  const approvals = prepareTable<Approval, "id">(
    db,
    "approvals",
    "id",
    ["agentId", "action", "summary", "reason", "createdAt", "sessionId", "expiresAt"],
    "createdAt DESC, id",
  )
  const sessions = prepareTable<Session, "id">(
    db,
    "sessions",
    "id",
    ["agentId", "startedBy", "task", "startedAt"],
    "startedAt DESC, id",
    ["startedBy"],
  )

  const runningBuilds = db.query<{ count: number }, [string]>(
    "SELECT COUNT(*) AS count FROM builds WHERE runner = ? AND state = 'running'",
  )
  const insertLog = db.query<LogLine, [number, number, LogLine["stream"], string]>(`
    INSERT INTO build_logs (build_id, seq, at, stream, text)
    SELECT ?1, COALESCE(MAX(seq), 0) + 1, ?2, ?3, ?4 FROM build_logs WHERE build_id = ?1
    RETURNING seq AS n, at, stream, text
  `)
  const readLog = db.query<LogLine, [number, number, number]>(`
    SELECT seq AS n, at, stream, text FROM build_logs
    WHERE build_id = ? AND seq >= ? ORDER BY seq LIMIT ?
  `)
  const tailLog = db.query<LogLine, [number, number]>(`
    SELECT * FROM (
      SELECT seq AS n, at, stream, text FROM build_logs WHERE build_id = ? ORDER BY seq DESC LIMIT ?
    ) ORDER BY n
  `)
  const insertFetch = db.query("INSERT INTO update_fetches (update_id, device_id, at) VALUES (?, ?, ?)")
  const setDeviceCount = db.query<{ devices: number }, [string]>(`
    UPDATE updates SET devices = (
      SELECT COUNT(DISTINCT device_id) FROM update_fetches WHERE update_id = ?1
    ) WHERE id = ?1 RETURNING devices
  `)

  const insertEvent = db.query(`
    INSERT INTO session_events (session_id, seq, at, state, tool, text, note)
    SELECT ?1, COALESCE(MAX(seq) + 1, 0), ?2, ?3, ?4, ?5, ?6 FROM session_events WHERE session_id = ?1
  `)
  const readEvents = db.query<Record<string, StoredValue>, [string]>(`
    SELECT at, state, tool, text, note FROM session_events WHERE session_id = ? ORDER BY seq
  `)
  const deleteEvents = db.query("DELETE FROM session_events WHERE session_id = ?")

  const uncachedStep = db.query<{ durationMs: number }, [string, Os, string]>(
    "SELECT durationMs FROM uncached_build_steps WHERE projectRoot = ? AND os = ? AND step = ?",
  )
  const recordUncachedStep = db.query(`
    INSERT INTO uncached_build_steps (projectRoot, os, step, durationMs) VALUES (?, ?, ?, ?)
    ON CONFLICT (projectRoot, os, step) DO UPDATE SET durationMs = excluded.durationMs
  `)

  function appendSessionEvent(sessionId: string, event: SessionEvent): void {
    insertEvent.run(sessionId, event.at, event.state, event.tool, event.text, event.note ?? null)
  }

  function withEvents(session: Session): AgentSession {
    return { ...session, events: readEvents.all(session.id).map((row) => decode<SessionEvent>(row, [])) }
  }

  return {
    transaction: (work) => db.transaction(work).immediate(),
    insertBuild: (build) => builds.insert(build),
    updateBuild: builds.update,
    uncachedStepDuration: (root, os, step) => uncachedStep.get(root, os, step)?.durationMs,
    recordUncachedStep: (root, os, step, durationMs) => {
      recordUncachedStep.run(root, os, step, durationMs)
    },
    listBuilds: (limit = 50) => builds.list(limit),
    countRunningBuilds: (runner) => runningBuilds.get(runner)?.count ?? 0,
    appendLog(buildId, stream, text) {
      const line = insertLog.get(buildId, Date.now(), stream, text)
      if (!line) throw new Error(`Could not append log line for build ${buildId}`)
      return line
    },
    readLog: (buildId, { from = 1, limit = -1 } = {}) => readLog.all(buildId, from, limit),
    tailLog: (buildId, limit = 200) => tailLog.all(buildId, limit),
    insertSubmission: (submission) => submissions.insert(submission),
    updateSubmission: submissions.update,
    listSubmissions: submissions.list,
    insertChannel: channels.insert,
    updateChannel: channels.update,
    listChannels: channels.list,
    insertUpdate: updates.insert,
    updateUpdate: updates.update,
    listUpdates: updates.list,
    recordFetch: db.transaction((updateId: string, deviceId: string, at = Date.now()) => {
      insertFetch.run(updateId, deviceId, at)
      setDeviceCount.get(updateId)
    }).immediate,
    updateDeviceCount: (updateId) => setDeviceCount.get(updateId)?.devices ?? 0,
    insertAgent: agents.insert,
    updateAgent: agents.update,
    listAgents: agents.list,
    insertApproval: approvals.insert,
    updateApproval: approvals.update,
    listApprovals: approvals.list,
    insertSession: db.transaction(({ events, ...session }: AgentSession) => {
      const inserted = sessions.insert(session)
      for (const event of events) appendSessionEvent(inserted.id, event)
      return withEvents(inserted)
    }).immediate,
    updateSession: db.transaction((id: string, { events, ...patch }: Partial<Omit<AgentSession, "id">>) => {
      const session = sessions.update(id, patch)
      if (!session) return undefined
      if (events !== undefined) {
        deleteEvents.run(id)
        for (const event of events) appendSessionEvent(id, event)
      }
      return withEvents(session)
    }).immediate,
    listSessions: db.transaction((limit?: number) => sessions.list(limit).map(withEvents)),
    appendSessionEvent,
    close: () => db.close(),
    getBuild(id) {
      const row = db.query<Record<string, StoredValue>, [number]>("SELECT * FROM builds WHERE id = ?").get(id)
      return row ? decode<Build>(row, ["by", "steps", "cache", "triage"]) : undefined
    },
    getAgent(id) {
      const row = db.query<Record<string, StoredValue>, [string]>("SELECT * FROM agents WHERE id = ?").get(id)
      return row ? decode<Agent>(row, ["permissions"], ["working", "paused"]) : undefined
    },
    putAgentToken: (agentId, hash) => {
      db.query("INSERT INTO agent_tokens (agentId, hash) VALUES (?, ?)").run(agentId, hash)
    },
    listAgentTokens: () =>
      db.query<{ agentId: string; hash: string }, []>("SELECT agentId, hash FROM agent_tokens").all(),
    removeAgentToken: (id) => db.query("DELETE FROM agent_tokens WHERE agentId = ?").run(id).changes === 1,
    getApproval(id) {
      const row = db.query<Record<string, StoredValue>, [string]>("SELECT * FROM approvals WHERE id = ?").get(id)
      return row ? decode<Approval>(row, []) : undefined
    },
    resolveApproval(id, decision, by) {
      if (by.kind !== "human" || !by.name.trim()) return false
      return (
        db
          .query(`
        UPDATE approvals SET status = ?, approvedBy = ?
        WHERE id = ? AND status IS NULL AND expiresAt > ?
      `)
          .run(decision, by.name, id, Date.now()).changes === 1
      )
    },
    expireApproval(id) {
      db.query("UPDATE approvals SET status = 'expired' WHERE id = ? AND status IS NULL").run(id)
    },
  }
}
