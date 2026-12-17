/** Live picture of one department (or a whole location): agents, nodes, server, stats and recent activity. */
import express, { type Response } from "express";
import { statSync } from "node:fs";
import os from "node:os";
import { z } from "zod";
import type { Config } from "./config.js";
import { isStopped, marks, rows, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";
import { sees } from "./org.js";
import { listWorkers } from "./runtime.js";

const num = (v: unknown) => Number(v ?? 0);

export function overviewRoutes(db: Db, config: Config) {
  const router = express.Router();
  router.get("/overview", async (req, res: Response) => {
    const user = res.locals.user as Actor;
    const q = z.object({ level: z.string().max(40), department: z.string().max(40).optional() }).parse(req.query);
    const departments = (await rows<{ key: string; name: string }>(db, "SELECT key,name FROM departments WHERE level=?", [q.level]))
      .filter((d) => sees(user, q.level, d.key) && (!q.department || d.key === q.department));
    if (!departments.length) throw new Problem("department not found", 404);
    const keys = departments.map((d) => d.key);
    const ks = marks(keys);
    const floors = [q.level, "*"];

    const [projects] = await rows<{ total: number; open: number }>(db,
      `SELECT COUNT(*) total, COALESCE(SUM(p.status<>'done'),0) open FROM projects p JOIN departments d ON d.id=p.department_id
       WHERE d.level=? AND d.key IN (${ks})`, [q.level, ...keys]);
    const [cases] = await rows<Record<string, number>>(db,
      `SELECT COALESCE(SUM(status='queued'),0) queued, COALESCE(SUM(status='running'),0) running,
         COALESCE(SUM(status='failed'),0) failed,
         COALESCE(SUM(status='done' AND updated_at >= datetime('now','-7 days')),0) done_week
       FROM cases WHERE department IN (${ks}) AND floor IN (?,?)`, [...keys, ...floors]);
    const [actions] = await rows<Record<string, number>>(db,
      `SELECT COALESCE(SUM(a.status='pending'),0) pending, COALESCE(SUM(a.status='approved'),0) approved,
         COALESCE(SUM(a.status IN ('blocked','failed','unknown')),0) problems
       FROM actions a JOIN cases k ON k.id=a.case_id WHERE k.department IN (${ks}) AND k.floor IN (?,?)`, [...keys, ...floors]);
    const [usage] = await rows<Record<string, number>>(db,
      `SELECT COALESCE(SUM(u.total_tokens),0) tokens, COALESCE(SUM(u.cost),0) cost, COUNT(*) calls
       FROM ai_usage u LEFT JOIN cases k ON k.id=u.case_id
       WHERE u.department IN (${ks}) AND (k.id IS NULL OR k.floor IN (?,?)) AND u.at >= datetime('now','-30 days')`, [...keys, ...floors]);
    const [currency] = await rows<{ currency: string }>(db, "SELECT currency FROM model_prices WHERE model<>'' ORDER BY updated_at DESC LIMIT 1");

    const stopped = await isStopped(db);
    const nodes = (await listWorkers(db, stopped)).filter((w) =>
      (w.departments.includes("*") || w.departments.some((d) => keys.includes(d))) && (w.floors.includes("*") || w.floors.includes(q.level)));

    const found = await rows<{ id: string; title: string; purpose: string; department: string; active: number; is_manager: number; may: string }>(db,
      `SELECT id,title,purpose,department,active,is_manager,may FROM agents WHERE department IN (${ks}) AND level IN ('*',?) ORDER BY department, is_manager DESC, title`,
      [...keys, q.level]);
    const work = await rows<{ agent: string; pending: number; approved: number; done: number; problems: number }>(db,
      `SELECT a.agent, SUM(a.status='pending') pending, SUM(a.status IN ('approved','running')) approved,
         SUM(a.status='done' AND a.updated_at >= datetime('now','-7 days')) done, SUM(a.status IN ('blocked','failed','unknown')) problems
       FROM actions a JOIN cases k ON k.id=a.case_id WHERE k.department IN (${ks}) AND k.floor IN (?,?) GROUP BY a.agent`, [...keys, ...floors]);
    const agents = found.map((a) => {
      const w = work.find((x) => x.agent === a.id);
      const node = nodes.find((n) => n.online && n.currentAgent === a.id);
      const pending = num(w?.pending);
      const state = !a.active ? "off" : node ? "working" : pending ? "waiting" : num(w?.approved) ? "queued" : "idle";
      return { id: a.id, title: a.title, purpose: a.purpose, department: a.department, manager: Boolean(a.is_manager), state,
        task: node?.currentTask ?? null, caseId: node?.currentCaseId ?? null, node: node?.name ?? null,
        pending, queued: num(w?.approved), doneWeek: num(w?.done), problems: num(w?.problems) };
    });

    const activity = await rows(db,
      `SELECT l.at, l.actor, l.event, l.case_id, k.workflow FROM audit_log l JOIN cases k ON k.id=l.case_id
       WHERE k.department IN (${ks}) AND k.floor IN (?,?) ORDER BY l.id DESC LIMIT 8`, [...keys, ...floors]);

    // Server resources are shared by the whole office.
    const [pages] = await rows<{ page_count: number }>(db, "PRAGMA page_count");
    const [pageSize] = await rows<{ page_size: number }>(db, "PRAGMA page_size");
    let dbBytes = num(pages?.page_count) * num(pageSize?.page_size);
    try { const file = config.DATABASE_URL.replace(/^sqlite:\/\//, ""); dbBytes = statSync(file).size; } catch { /* keep the page count estimate */ }
    const cores = os.cpus().length || 1;
    const queue = num(cases?.queued) + num(actions?.approved);

    res.json({
      scope: { level: q.level, department: q.department ?? null, name: q.department ? departments[0]!.name : "All departments", stopped },
      stats: { projects: num(projects?.total), openProjects: num(projects?.open), queued: num(cases?.queued), running: num(cases?.running),
        failed: num(cases?.failed), doneWeek: num(cases?.done_week), pending: num(actions?.pending), problems: num(actions?.problems),
        tokens: num(usage?.tokens), cost: num(usage?.cost), calls: num(usage?.calls), currency: currency?.currency ?? "USD" },
      agents,
      nodes: nodes.map((n) => ({ id: n.id, name: n.name, host: n.host, state: n.state, online: n.online, departments: n.departments,
        currentAgent: n.currentAgent, currentTask: n.currentTask, processed: n.processed, ageSeconds: n.ageSeconds, startedAt: n.startedAt })),
      server: { load: os.loadavg()[0] ?? 0, cores, memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem(),
        processMem: process.memoryUsage().rss, uptime: os.uptime(), dbBytes, queue, host: os.hostname() },
      activity,
    });
  });
  return router;
}
