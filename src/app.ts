import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { login, logout, session } from "./auth.js";
import type { Config } from "./config.js";
import { audit, exec, isStopped, json, marks, rows, type Db } from "./db.js";
import { openCase, Problem, resolve, retry, type Actor } from "./engine.js";
import { WORKFLOWS } from "./office.js";
import { levelExists, orgRoutes } from "./org.js";

const COOKIE = "office_session";
const token = (req: Request) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
const id = z.coerce.number().int().positive();

export function createApp(db: Db, config: Config) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY); // number of reverse proxies in front
  const secure = config.APP_ORIGIN.startsWith("https:");
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: secure ? [] : null } }, hsts: secure }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", async (_req, res) => { await rows(db, "SELECT 1"); res.json({ ok: true }); });

  // CSRF: browsers cannot set this header cross-site, and the Origin must match when present.
  app.use("/api", (req, _res, next) => {
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      if (req.headers["x-office"] !== "1" || (origin && origin !== new URL(config.APP_ORIGIN).origin))
        throw new Problem("request blocked", 403);
    }
    next();
  });

  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false });
  app.post("/api/login", limiter, async (req, res) => {
    const { email, password } = z.object({ email: z.string().max(190), password: z.string().max(200) }).parse(req.body);
    const value = await login(db, email, password);
    if (!value) throw new Problem("wrong email or password", 401);
    res.cookie(COOKIE, value, { httpOnly: true, sameSite: "strict", secure, maxAge: 8 * 3600_000, path: "/" }).json({ ok: true });
  });

  app.use("/api", async (req, res, next) => {
    const user = await session(db, token(req));
    if (!user) throw new Problem("sign in first", 401);
    res.locals.user = user;
    next();
  });
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => { if (me(res).role !== "admin") throw new Problem("admins only", 403); return me(res); };

  /** Who may see which cases: admins all, approvers their department and floor, staff their own. */
  const scope = (u: Actor): [string, unknown[]] => {
    if (u.role === "admin" || (u.role === "approver" && u.department === "*")) return ["1=1", []];
    const conditions: string[] = [];
    const args: unknown[] = [];
    if (u.role === "approver") {
      if (u.department !== "*") {
        conditions.push("k.department=?");
        args.push(u.department);
      }
      if (u.floor !== "*") {
        conditions.push("k.floor=?");
        args.push(u.floor);
      }
      return [conditions.length ? conditions.join(" AND ") : "1=1", args];
    }
    return ["k.created_by=?", [u.id]];
  };

  app.post("/api/logout", async (req, res) => { await logout(db, token(req)); res.clearCookie(COOKIE).json({ ok: true }); });
  app.get("/api/me", async (_req, res) => { res.json({ ...me(res), stopped: await isStopped(db) }); });
  app.get("/api/workflows", (_req, res) => {
    res.json(Object.entries(WORKFLOWS).map(([key, w]) => ({ key, title: w.title, fields: w.fields })));
  });

  app.get("/api/dashboard", async (_req, res) => {
    const [where, args] = scope(me(res));
    const [cases, actions] = await Promise.all([
      rows(db, `SELECT k.id,k.workflow,k.floor,k.status,k.updated_at FROM cases k WHERE ${where} ORDER BY k.updated_at DESC LIMIT 20`, args),
      rows(db, `SELECT a.id,a.case_id,a.agent,a.kind,a.status,a.updated_at FROM actions a JOIN cases k ON k.id=a.case_id
        WHERE a.status IN ('running','pending','approved') AND ${where} ORDER BY a.updated_at DESC LIMIT 20`, args),
    ]);
    const [summary] = await rows<{ queued: number; running: number; done: number; failed: number }>(db,
      `SELECT SUM(k.status='queued') queued, SUM(k.status='running') running, SUM(k.status='done') done, SUM(k.status='failed') failed
       FROM cases k WHERE ${where}`, args);
    const [waiting] = await rows<{ pending: number; problems: number }>(db,
      `SELECT SUM(a.status='pending') pending, SUM(a.status IN ('blocked','failed','unknown')) problems
       FROM actions a JOIN cases k ON k.id=a.case_id WHERE ${where}`, args);
    res.json({ pending: Number(waiting?.pending ?? 0), problems: Number(waiting?.problems ?? 0), summary: { queued: Number(summary?.queued ?? 0), running: Number(summary?.running ?? 0), done: Number(summary?.done ?? 0), failed: Number(summary?.failed ?? 0) }, cases, actions });
  });

  app.post("/api/cases", async (req, res) => {
    const body = z.object({ workflow: z.string(), input: z.record(z.string(), z.string().max(20_000)), floor: z.string().optional() }).parse(req.body);
    const u = me(res);
    const targetFloor = body.floor && u.floor === "*" ? body.floor : u.floor;
    if (targetFloor !== "*" && !(await levelExists(db, targetFloor))) throw new Problem("level not found");
    res.status(201).json({ id: await openCase(db, body.workflow, body.input, u.id, u.email, targetFloor) });
  });
  app.get("/api/cases", async (_req, res) => {
    const [where, args] = scope(me(res));
    res.json(await rows(db, `SELECT k.id,k.workflow,k.floor,k.department,k.status,k.error,k.created_at FROM cases k WHERE ${where} ORDER BY k.id DESC LIMIT 100`, args));
  });
  app.get("/api/cases/:id/log", async (req, res) => {
    const caseId = id.parse(req.params.id);
    const [where, args] = scope(me(res));
    if (!(await rows(db, `SELECT 1 FROM cases k WHERE k.id=? AND ${where}`, [caseId, ...args])).length) throw new Problem("case not found", 404);
    const log = await rows<{ detail: unknown }>(db, "SELECT at,actor,event,detail FROM audit_log WHERE case_id=? ORDER BY id", [caseId]);
    res.json(log.map((l) => ({ ...l, detail: json(l.detail) })));
  });

  app.get("/api/actions", async (req, res) => {
    const view = z.enum(["pending", "problems"]).default("pending").parse(req.query.view);
    const [where, args] = scope(me(res));
    const statuses = view === "pending" ? ["pending"] : ["blocked", "failed", "unknown"];
    const found = await rows<{ payload: unknown }>(db, `SELECT a.id,a.case_id,a.agent,a.kind,a.payload,a.status,a.note,k.floor,k.department
      FROM actions a JOIN cases k ON k.id=a.case_id WHERE a.status IN (${marks(statuses)}) AND ${where} ORDER BY a.id LIMIT 200`, [...statuses, ...args]);
    res.json(found.map((a) => ({ ...a, payload: json(a.payload) })));
  });
  app.post("/api/actions/:id/approve", async (req, res) => {
    const { body } = z.object({ body: z.string().max(20_000).optional() }).parse(req.body ?? {});
    await resolve(db, me(res), id.parse(req.params.id), true, { body });
    res.json({ ok: true });
  });
  app.post("/api/actions/:id/reject", async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(1).max(500) }).parse(req.body);
    await resolve(db, me(res), id.parse(req.params.id), false, { reason });
    res.json({ ok: true });
  });

  app.post("/api/actions/:id/retry", async (req, res) => {
    await retry(db, me(res), id.parse(req.params.id));
    res.json({ ok: true });
  });

  app.use("/api", orgRoutes(db));

  app.post("/api/stop", async (req, res) => {
    const user = admin(res);
    const { stopped } = z.object({ stopped: z.boolean() }).parse(req.body);
    await exec(db, "UPDATE settings SET value=? WHERE name='stopped'", [stopped ? "1" : "0"]);
    await audit(db, null, user.email, stopped ? "office_stopped" : "office_resumed");
    res.json({ ok: true });
  });

  app.get("/api/purchase-orders", async (_req, res) => {
    const u = me(res);
    if (u.role !== "admin" && u.department !== "finance") throw new Problem("finance only", 403);
    res.json(await rows(db, "SELECT po,vendor,amount FROM purchase_orders ORDER BY po DESC LIMIT 500"));
  });
  app.post("/api/purchase-orders", async (req, res) => {
    const user = admin(res);
    const po = z.object({ po: z.string().trim().min(1).max(60), vendor: z.string().trim().min(1).max(190), amount: z.coerce.number().positive().max(1e11) }).parse(req.body);
    const done = await exec(db, "INSERT OR IGNORE INTO purchase_orders VALUES(?,?,?)", [po.po, po.vendor, po.amount]);
    if (!done.affectedRows) throw new Problem("that PO number already exists", 409);
    await audit(db, null, user.email, "po_added", po);
    res.status(201).json({ ok: true });
  });

  app.use("/api", () => { throw new Problem("not found", 404); });

  const web = join(fileURLToPath(new URL("..", import.meta.url)), "web", "dist");
  if (existsSync(web)) app.use(express.static(web));

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof Problem) return void res.status(error.status).json({ error: error.message });
    if (error instanceof z.ZodError) return void res.status(400).json({ error: "invalid input" });
    const status = (error as { status?: number }).status;
    if (status && status < 500) return void res.status(status).json({ error: "bad request" });
    console.error(error);
    res.status(500).json({ error: "something went wrong" });
  });
  return app;
}
