import sqlite3 from "sqlite3";
import { open, type Database } from "sqlite";
import { AGENTS, SKILL_COLLECTIONS } from "./office.js";
import { seedExtensions } from "./extensions.js";
import { encryptionEnabled, seal, SECRET_COLUMN_NAMES, SECRET_COLUMNS, unseal } from "./secrets.js";

/** Something you can run SQL on: the database itself, or the open transaction. */
export interface Conn {
  all<T>(sql: string, args?: unknown[]): Promise<T[]>;
  run(sql: string, args?: unknown[]): Promise<{ insertId: number; affectedRows: number }>;
}
export interface Db extends Conn {
  transaction<T>(work: (c: Conn) => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

export function connect(url: string): Db {
  const ready: Promise<Database> = open({ filename: url.replace(/^sqlite:\/\//, ""), driver: sqlite3.Database })
    .then(async (d) => {
      await d.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
      return d;
    });

  const raw: Conn = {
    async all<T>(sql: string, args: unknown[] = []) {
      const found = await (await ready).all<Record<string, unknown>[]>(sql, args);
      for (const row of found)
        for (const column of SECRET_COLUMN_NAMES)
          if (typeof row[column] === "string") row[column] = unseal(row[column]);
      return found as T[];
    },
    async run(sql, args = []) {
      const r = await (await ready).run(sql, args);
      return { insertId: r.lastID ?? 0, affectedRows: r.changes ?? 0 };
    },
  };

  // One connection, so everything takes turns. Otherwise other requests would join an open transaction.
  let tail: Promise<unknown> = Promise.resolve();
  const turn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.catch(() => {});
    return next;
  };

  return {
    all: <T>(sql: string, args?: unknown[]) => turn(() => raw.all<T>(sql, args)),
    run: (sql, args) => turn(() => raw.run(sql, args)),
    transaction: (work) => turn(async () => {
      await raw.run("BEGIN IMMEDIATE");
      try {
        const result = await work(raw);
        await raw.run("COMMIT");
        return result;
      } catch (error) {
        await raw.run("ROLLBACK");
        throw error;
      }
    }),
    end: () => turn(async () => (await ready).close()),
  };
}

export const rows = <T>(db: Conn, sql: string, args: unknown[] = []) => db.all<T>(sql, args);
export const exec = (db: Conn, sql: string, args: unknown[] = []) => db.run(sql, args);
export const tx = <T>(db: Db, work: (c: Conn) => Promise<T>) => db.transaction(work);
export const json = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;
/** "?,?,?" for an IN (...) list. */
export const marks = (list: unknown[]) => list.map(() => "?").join(",");

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL,
    department TEXT NOT NULL, floor TEXT NOT NULL DEFAULT '*', active BOOLEAN NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at DATETIME NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS cases(id INTEGER PRIMARY KEY AUTOINCREMENT, workflow TEXT NOT NULL,
    department TEXT NOT NULL, floor TEXT NOT NULL DEFAULT '*', input TEXT NOT NULL, created_by INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', error TEXT, plan TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(created_by) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS actions(id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL, step_no INTEGER NOT NULL,
    agent TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT, approved_by INTEGER, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(case_id, step_no), FOREIGN KEY(case_id) REFERENCES cases(id))`,
  `CREATE TABLE IF NOT EXISTS agent_levels(agent TEXT, kind TEXT,
    level TEXT NOT NULL DEFAULT 'trainee', streak INTEGER NOT NULL DEFAULT 0,
    since DATETIME NOT NULL, last_error DATETIME, PRIMARY KEY(agent, kind))`,
  `CREATE TABLE IF NOT EXISTS purchase_orders(po TEXT PRIMARY KEY, vendor TEXT NOT NULL, amount NUMERIC(14,2) NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS posted_invoices(vendor TEXT, invoice_no TEXT, action_id INTEGER NOT NULL,
    PRIMARY KEY(vendor, invoice_no))`,
  `CREATE TABLE IF NOT EXISTS audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    case_id INTEGER, actor TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL, size INTEGER NOT NULL, department TEXT NOT NULL, floor TEXT NOT NULL DEFAULT '*',
    case_id INTEGER, document_type TEXT NOT NULL DEFAULT 'general', uploaded_by INTEGER NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(case_id) REFERENCES cases(id) ON DELETE SET NULL, FOREIGN KEY(uploaded_by) REFERENCES users(id))`,
  `CREATE TABLE IF NOT EXISTS report_snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '*', floor TEXT NOT NULL DEFAULT '*', payload TEXT NOT NULL,
    created_by INTEGER NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(created_by) REFERENCES users(id))`,
  // Building: levels -> departments -> projects -> tasks, and the agents that do the tasks.
  `CREATE TABLE IF NOT EXISTS levels(code TEXT PRIMARY KEY, name TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS departments(id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL,
    key TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(level, key), FOREIGN KEY(level) REFERENCES levels(code))`,
  `CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY AUTOINCREMENT, department_id INTEGER NOT NULL,
    name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'planned', due TEXT,
    created_by INTEGER NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(department_id) REFERENCES departments(id))`,
  `CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL,
    title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', agent TEXT NOT NULL, kind TEXT NOT NULL,
    recipient TEXT NOT NULL DEFAULT '', case_id INTEGER, created_by INTEGER NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, title TEXT NOT NULL, job TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT '', department TEXT NOT NULL, level TEXT NOT NULL DEFAULT '*', may TEXT NOT NULL,
    sensitive BOOLEAN NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT 1, builtin BOOLEAN NOT NULL DEFAULT 0,
    is_manager BOOLEAN NOT NULL DEFAULT 0, ai_provider TEXT NOT NULL DEFAULT '', ai_model TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS skill_collections(id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', skills TEXT NOT NULL DEFAULT '[]',
    builtin BOOLEAN NOT NULL DEFAULT 0, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS whatsapp_messages(message_id TEXT PRIMARY KEY, from_phone TEXT NOT NULL,
    sender_name TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, case_id INTEGER, received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS whatsapp_outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, action_id INTEGER UNIQUE,
    to_phone TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', note TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS worker_nodes(id TEXT PRIMARY KEY, name TEXT NOT NULL, host TEXT NOT NULL, pid INTEGER,
    departments TEXT NOT NULL DEFAULT '*', floors TEXT NOT NULL DEFAULT '*', status TEXT NOT NULL DEFAULT 'online',
    current_agent TEXT, current_task TEXT, current_kind TEXT, current_phase TEXT, current_case_id INTEGER,
    processed INTEGER NOT NULL DEFAULT 0, started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  // Sign-in: OAuth/OIDC state (one-time) and QR device-pairing tickets.
  `CREATE TABLE IF NOT EXISTS auth_states(state TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT,
    expires_at DATETIME NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS qr_logins(id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', user_id INTEGER, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL, approved_at DATETIME, consumed_at DATETIME,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`,
  // AI usage, per-model pricing and custom social channels that can be added in Settings.
  `CREATE TABLE IF NOT EXISTS ai_usage(id INTEGER PRIMARY KEY AUTOINCREMENT, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    provider TEXT NOT NULL, model TEXT NOT NULL, agent TEXT, department TEXT, case_id INTEGER,
    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0, cost NUMERIC(14,6) NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD')`,
  `CREATE INDEX IF NOT EXISTS ai_usage_at ON ai_usage(at)`,
  `CREATE TABLE IF NOT EXISTS model_prices(model TEXT PRIMARY KEY, input_per_million NUMERIC(14,6) NOT NULL DEFAULT 0,
    output_per_million NUMERIC(14,6) NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'USD',
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS social_channels(id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL, endpoint TEXT NOT NULL, token TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  // Extension modules added in Settings: webhook/API tools with subscriptions and free-form config.
  `CREATE TABLE IF NOT EXISTS extensions(id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom', description TEXT NOT NULL DEFAULT '',
    endpoint TEXT NOT NULL DEFAULT '', token TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '',
    events TEXT NOT NULL DEFAULT '', config TEXT NOT NULL DEFAULT '{}', active BOOLEAN NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS ai_providers(id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL, endpoint TEXT NOT NULL, api_key TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '', fallback_model TEXT NOT NULL DEFAULT '',
    auto_route BOOLEAN NOT NULL DEFAULT 1, failover BOOLEAN NOT NULL DEFAULT 1,
    is_local BOOLEAN NOT NULL DEFAULT 0, active BOOLEAN NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
];

export async function migrate(db: Db): Promise<void> {
  for (const statement of SCHEMA) await db.run(statement);
  // Databases made before floors existed.
  for (const table of ["users", "cases"]) {
    const columns = await db.all<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!columns.some((c) => c.name === "floor")) await db.run(`ALTER TABLE ${table} ADD COLUMN floor TEXT NOT NULL DEFAULT '*'`);
  }
  const caseColumns = await db.all<{ name: string }>("PRAGMA table_info(cases)");
  if (!caseColumns.some((c) => c.name === "plan")) await db.run("ALTER TABLE cases ADD COLUMN plan TEXT");
  const workerColumns = await db.all<{ name: string }>("PRAGMA table_info(worker_nodes)");
  if (!workerColumns.some((c) => c.name === "current_phase")) await db.run("ALTER TABLE worker_nodes ADD COLUMN current_phase TEXT");
  const agentColumns = await db.all<{ name: string }>("PRAGMA table_info(agents)");
  if (!agentColumns.some((c) => c.name === "purpose")) await db.run("ALTER TABLE agents ADD COLUMN purpose TEXT NOT NULL DEFAULT ''");
  if (!agentColumns.some((c) => c.name === "is_manager")) {
    await db.run("ALTER TABLE agents ADD COLUMN is_manager BOOLEAN NOT NULL DEFAULT 0");
    await db.run("UPDATE agents SET is_manager=1 WHERE id='lead'");
  }
  if (!agentColumns.some((c) => c.name === "ai_provider"))
    await db.run("ALTER TABLE agents ADD COLUMN ai_provider TEXT NOT NULL DEFAULT ''");
  if (!agentColumns.some((c) => c.name === "avatar_glb"))
    await db.run("ALTER TABLE agents ADD COLUMN avatar_glb TEXT NOT NULL DEFAULT ''");
  const taskColumns = await db.all<{ name: string }>("PRAGMA table_info(tasks)");
  if (!taskColumns.some((c) => c.name === "proposed")) await db.run("ALTER TABLE tasks ADD COLUMN proposed BOOLEAN NOT NULL DEFAULT 0");
  await db.run("INSERT OR IGNORE INTO settings VALUES('stopped','0')");
  await db.run("INSERT OR IGNORE INTO model_prices(model,input_per_million,output_per_million,currency) VALUES('fake-local',0,0,'USD')");
  await db.run("INSERT OR IGNORE INTO model_prices(model,input_per_million,output_per_million,currency) VALUES('fake-cloud',0,0,'USD')");

  for (const collection of SKILL_COLLECTIONS)
    await db.run("INSERT OR IGNORE INTO skill_collections(key,label,description,skills,builtin) VALUES(?,?,?,?,1)",
      [collection.key, collection.label, collection.description, JSON.stringify(collection.skills)]);

  await seedExtensions(db);

  const [providerTemplate] = await db.all<{ ai_provider: string; ai_model: string }>(
    "SELECT ai_provider,ai_model FROM agents WHERE builtin=1 AND ai_provider<>'' ORDER BY id LIMIT 1");
  for (const [name, a] of Object.entries(AGENTS)) {
    await db.run(`INSERT OR IGNORE INTO agents(id,title,job,purpose,department,may,sensitive,builtin,is_manager,ai_provider,ai_model,avatar_glb) VALUES(?,?,?,?,?,?,?,1,?,?,?,?)`,
      [name, a.title, a.job, a.purpose, a.department, JSON.stringify(a.may), a.sensitive ? 1 : 0, a.manager ? 1 : 0,
        providerTemplate?.ai_provider ?? "", providerTemplate?.ai_model ?? "", a.avatarGlb ?? ""]);
    // Built-in agents that existed before purpose/avatar was stored get their description filled in.
    await db.run("UPDATE agents SET purpose=? WHERE id=? AND purpose=''", [a.purpose, name]);
    await db.run("UPDATE agents SET avatar_glb=? WHERE id=? AND avatar_glb=''", [a.avatarGlb ?? "", name]);
  }

  // Give automatically-created locations a human-friendly name (for example, Ground
  // instead of "Level ground"). Keep explicitly renamed locations unchanged.
  const generatedLevels = await db.all<{ code: string; name: string }>("SELECT code,name FROM levels");
  for (const level of generatedLevels) {
    if (level.name === `Level ${level.code}`) {
      const name = level.code.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
      await db.run("UPDATE levels SET name=? WHERE code=?", [name, level.code]);
    }
  }

  // First start: keep floors already used by users or cases, else make Ground with the built-in departments.
  if (!(await db.all("SELECT 1 FROM levels")).length) {
    const used = await db.all<{ floor: string }>("SELECT floor FROM users WHERE floor<>'*' UNION SELECT floor FROM cases WHERE floor<>'*'");
    for (const code of used.length ? used.map((u) => u.floor) : ["ground"]) {
      const name = code.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
      await db.run("INSERT INTO levels VALUES(?,?)", [code, name]);
      for (const [key, name] of [["admin", "Admin"], ["finance", "Finance"], ["sales", "Sales"], ["communications", "Communications"], ["it", "IT"]])
        await db.run("INSERT INTO departments(level,key,name) VALUES(?,?,?)", [code, key, name]);
    }
  }
  // Older databases were seeded before Communications / IT existed. Built-in WhatsApp/IT agents need
  // their department rows so the department and its agents appear in Building, Agents and Reports.
  const allLevels = await db.all<{ code: string }>("SELECT code FROM levels");
  for (const { code } of allLevels) {
    for (const [key, name] of [["communications", "Communications"], ["it", "IT"]]) {
      if (!(await db.all("SELECT 1 FROM departments WHERE level=? AND key=?", [code, key])).length)
        await db.run("INSERT INTO departments(level,key,name) VALUES(?,?,?)", [code, key, name]);
    }
  }
  await sealStoredSecrets(db);
}

/** Encrypt anything saved before OFFICE_SECRET_KEY was set. */
async function sealStoredSecrets(db: Db): Promise<void> {
  if (!encryptionEnabled()) return;
  let changed = 0;
  for (const [table, columns] of Object.entries(SECRET_COLUMNS)) {
    for (const column of columns) {
      // Select under another name so the value comes back as stored, not decrypted.
      const plain = await db.all<{ id: number; value: string }>(
        `SELECT id,${column} value FROM ${table} WHERE ${column}<>'' AND ${column}<>'{}' AND ${column} NOT LIKE 'enc:v1:%'`);
      for (const row of plain) await db.run(`UPDATE ${table} SET ${column}=? WHERE id=?`, [seal(row.value), row.id]);
      changed += plain.length;
    }
  }
  // Rewrite the file so the old plain text does not linger in free pages or the write-ahead log.
  if (changed) {
    await db.run("VACUUM");
    await db.all("PRAGMA wal_checkpoint(TRUNCATE)");
  }
}

export const audit = (db: Conn, caseId: number | null, actor: string, event: string, detail: object = {}) =>
  exec(db, "INSERT INTO audit_log(case_id,actor,event,detail) VALUES(?,?,?,?)", [caseId ?? null, actor, event, JSON.stringify(detail)]);

export async function isStopped(db: Conn): Promise<boolean> {
  const [row] = await db.all<{ value: string }>("SELECT value FROM settings WHERE name='stopped'");
  return row?.value !== "0";
}
