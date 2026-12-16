/** Worker nodes and the queue filter each worker is allowed to claim. */
import { hostname } from "node:os";
import type { Config } from "./config.js";
import { exec, rows, type Conn } from "./db.js";

export interface WorkerScope {
  id: string;
  name: string;
  host: string;
  pid: number;
  departments: string[];
  floors: string[];
}

export interface WorkerJob {
  agent?: string | null;
  task?: string | null;
  kind?: string | null;
  case_id?: number | null;
}

/** Milliseconds-ish window used to decide whether another worker is still alive. */
export const WORKER_ONLINE_SECONDS = 25;

const list = (value: string) => [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))];

export function workerScope(config: Config): WorkerScope {
  const host = hostname();
  const name = config.WORKER_NAME?.trim() || `${host}-${process.pid}`;
  const departments = list(config.WORKER_DEPARTMENT);
  const floors = list(config.WORKER_FLOOR);
  return {
    id: name,
    name,
    host,
    pid: process.pid,
    departments: departments.length ? departments : ["*"],
    floors: floors.length ? floors : ["*"],
  };
}

export async function registerWorker(db: Conn, worker: WorkerScope) {
  await exec(db, `INSERT INTO worker_nodes(id,name,host,pid,departments,floors,status,
      current_agent,current_task,current_kind,current_case_id,processed,started_at,last_seen)
    VALUES(?,?,?,?,?,?,'online',NULL,NULL,NULL,NULL,0,datetime('now'),datetime('now'))
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, host=excluded.host, pid=excluded.pid,
      departments=excluded.departments, floors=excluded.floors, status='online',
      current_agent=NULL, current_task=NULL, current_kind=NULL, current_case_id=NULL,
      processed=0, started_at=datetime('now'), last_seen=datetime('now')`,
    [worker.id, worker.name, worker.host, worker.pid, worker.departments.join(","), worker.floors.join(",")]);
}

export async function heartbeat(db: Conn, worker: WorkerScope) {
  const done = await exec(db, `UPDATE worker_nodes SET status='online', last_seen=datetime('now') WHERE id=?`, [worker.id]);
  if (!done.affectedRows) await registerWorker(db, worker);
}

export async function setWorkerJob(db: Conn, workerId: string, job: WorkerJob) {
  await exec(db, `UPDATE worker_nodes SET current_agent=?, current_task=?, current_kind=?, current_case_id=?,
      last_seen=datetime('now') WHERE id=?`,
    [job.agent ?? null, job.task ?? null, job.kind ?? null, job.case_id ?? null, workerId]);
}

export async function clearWorkerJob(db: Conn, workerId: string, countProcessed = true) {
  await exec(db, `UPDATE worker_nodes SET current_agent=NULL, current_task=NULL, current_kind=NULL, current_case_id=NULL,
      processed=processed+?, last_seen=datetime('now') WHERE id=?`, [countProcessed ? 1 : 0, workerId]);
}

export async function markWorkerOffline(db: Conn, workerId: string) {
  await exec(db, `UPDATE worker_nodes SET status='offline', current_agent=NULL, current_task=NULL,
      current_kind=NULL, current_case_id=NULL, last_seen=datetime('now') WHERE id=?`, [workerId]);
}

export interface ClaimFilter { sql: string; args: unknown[] }

/**
 * Which cases a worker may claim. A wildcard worker ("*") covers every department except the
 * ones that have a live specialist worker right now, so dedicated workers get their own queues
 * and the general worker picks up anything a stopped specialist left behind.
 */
export async function claimFilter(c: Conn, worker: WorkerScope | undefined, alias = "k"): Promise<ClaimFilter> {
  if (!worker) return { sql: "1=1", args: [] };
  const parts: string[] = [];
  const args: unknown[] = [];

  if (!worker.departments.includes("*")) {
    if (!worker.departments.length) return { sql: "1=0", args: [] };
    parts.push(`${alias}.department IN (${worker.departments.map(() => "?").join(",")})`);
    args.push(...worker.departments);
  } else {
    const specialists = await rows<{ departments: string }>(c,
      `SELECT departments FROM worker_nodes WHERE id<>? AND status='online'
         AND last_seen >= datetime('now', '-${WORKER_ONLINE_SECONDS} seconds')
         AND departments<>'*' AND departments<>''`, [worker.id]);
    const covered = [...new Set(specialists.flatMap((row) => list(row.departments)))];
    if (covered.length) {
      parts.push(`${alias}.department NOT IN (${covered.map(() => "?").join(",")})`);
      args.push(...covered);
    }
  }

  if (!worker.floors.includes("*")) {
    if (!worker.floors.length) return { sql: "1=0", args: [] };
    parts.push(`${alias}.floor IN (${worker.floors.map(() => "?").join(",")})`);
    args.push(...worker.floors);
  }

  return { sql: parts.length ? parts.join(" AND ") : "1=1", args };
}
