import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { login, logout, session, setSessionCookie, SESSION_COOKIE } from "./auth.js";
import type { Config } from "./config.js";
import { audit, exec, isStopped, json, marks, rows, type Db } from "./db.js";
import { dismiss, openCase, Problem, resolve, retry, type Actor } from "./engine.js";
import { WORKFLOWS } from "./office.js";
import { levelExists, orgRoutes } from "./org.js";
import { overviewRoutes } from "./overview.js";
import { listWorkers, summarizeWorkers } from "./runtime.js";
import { skillCollectionRoutes } from "./skillCollections.js";
import { settingsRoutes } from "./settings.js";
import { extensionActive, extensionRoutes } from "./extensions.js";
import { aiProviderRoutes } from "./aiProviders.js";
import { authRoutes } from "./sso.js";
import { ingestWhatsAppMessage, parseWhatsAppWebhook, verifyWhatsAppSignature } from "./whatsapp.js";
import { createWhatsAppExtensionRouter } from "./whatsappExtension.js";
import { createTelegramExtensionRouter } from "./telegramExtension.js";
import { createTelegramExtensionApiRouter } from "./telegramApi.js";
import { createDiscordExtensionRouter } from "./discordExtension.js";
import { createThreadsExtensionRouter } from "./threadsExtension.js";
import { createXExtensionRouter } from "./xExtension.js";
import { createLinkedInExtensionRouter } from "./linkedinExtension.js";
import { createWebExtensionRouter } from "./webExtension.js";
import multer from "multer";
import { proxyToExtensionService } from "./extensionServiceClient.js";

const COOKIE = SESSION_COOKIE;
const token = (req: Request) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? "";
const id = z.coerce.number().int().positive();
const MONEY_KIND_SET = ["post_entry", "payment"];
const moneyStatuses = ["approved", "running", "done"];
/** Messaging/social connection routes: they link accounts and send without approval, so admins only. */
const EXTENSION_PREFIXES = ["whatsapp", "telegram", "discord", "threads", "x", "linkedin", "web"].map((k) => `/api/${k}-ext`);
/**
 * OAuth providers redirect here from their own site, so the SameSite=Strict session cookie is not sent.
 * Each handler checks its one-time random state instead.
 */
const OAUTH_CALLBACKS = new Set(["/api/threads-ext/callback", "/api/x-ext/callback", "/api/linkedin-ext/callback"]);
const isOAuthCallback = (req: Request) => req.method === "GET" && OAUTH_CALLBACKS.has(req.originalUrl.split("?")[0]!);

interface MoneyMovement {
  id: number; direction: "in" | "out"; kind: string; status: string; amount: number;
  reference: string; counterparty: string; agent: string; case_id: number; at: string;
}

async function moneyFlow(db: Db, where: string, args: unknown[]) {
  const found = await rows<{
    id: number; case_id: number; agent: string; kind: string; status: string; payload: string; updated_at: string;
  }>(db, `SELECT a.id,a.case_id,a.agent,a.kind,a.status,a.payload,a.updated_at
    FROM actions a JOIN cases k ON k.id=a.case_id
    WHERE a.kind IN (${marks(MONEY_KIND_SET)}) AND ${where}
    ORDER BY a.updated_at DESC, a.id DESC`, [...MONEY_KIND_SET, ...args]);
  const amountOf = (payload: string) => {
    const p = json<{ amount?: unknown }>(payload);
    return typeof p.amount === "number" && Number.isFinite(p.amount) ? p.amount : null;
  };
  const inflow = 0, inflowCount = 0, pendingIn = 0;
  let outflow = 0, outflowCount = 0;
  let pendingOut = 0, problemsAmount = 0;
  const movements: MoneyMovement[] = [];
  for (const a of found) {
    const amount = amountOf(a.payload);
    if (amount == null) continue;
    // Supplier invoices and payments are both money leaving the business. Nothing here records income yet.
    const direction: "in" | "out" = "out";
    const committed = moneyStatuses.includes(a.status);
    if (committed) {
      outflow += amount; outflowCount++;
    } else if (a.status === "pending") {
      pendingOut += amount;
    } else if (["blocked", "failed", "unknown"].includes(a.status)) {
      problemsAmount += amount;
    }
    if (movements.length < 25) {
      const p = json<{ vendor?: string; invoice_no?: string; to?: string; subject?: string }>(a.payload);
      movements.push({
        id: a.id, direction, kind: a.kind, status: a.status, amount,
        reference: p.invoice_no ?? p.subject ?? `Action ${a.id}`,
        counterparty: p.vendor ?? p.to ?? "—",
        agent: a.agent, case_id: a.case_id, at: a.updated_at,
      });
    }
  }
  const [po] = await rows<{ count: number; total: number | null }>(db,
    "SELECT COUNT(*) count, SUM(amount) total FROM purchase_orders");
  const days: { date: string; inflow: number; outflow: number }[] = [];
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    days.push({ date: d.toISOString().slice(0, 10), inflow: 0, outflow: 0 });
  }
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const a of found) {
    if (!moneyStatuses.includes(a.status)) continue;
    const amount = amountOf(a.payload);
    if (amount == null) continue;
    const bucket = byDate.get(String(a.updated_at).slice(0, 10));
    if (!bucket) continue;
    bucket.outflow += amount;
  }
  return {
    inflow, outflow, netFlow: inflow - outflow, inflowCount, outflowCount,
    pendingIn, pendingOut, pendingTotal: pendingIn + pendingOut, problemsAmount,
    openPoAmount: Number(po?.total ?? 0), openPoCount: Number(po?.count ?? 0),
    trend: days, movements,
  };
}

export function createApp(db: Db, config: Config) {
  const app = express();
  const documentDir = join(process.cwd(), "data", "documents");
  mkdirSync(documentDir, { recursive: true });
  const documentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY); // number of reverse proxies in front
  const secure = config.APP_ORIGIN.startsWith("https:");
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: secure ? [] : null,
        "img-src": ["'self'", "data:", "blob:"],
        "connect-src": ["'self'", "blob:", "data:"],
        "worker-src": ["'self'", "blob:"],
        "script-src": ["'self'", "'wasm-unsafe-eval'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: secure,
  }));
  app.use(express.json({ limit: "100kb", verify: (req, _res, buffer) => {
    (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
  } }));

  app.get("/health", async (_req, res) => { await rows(db, "SELECT 1"); res.json({ ok: true }); });

  // WhatsApp Cloud API webhook: Meta calls these without an office session.
  app.get("/api/webhooks/whatsapp", (req, res) => {
    const mode = String(req.query["hub.mode"] ?? "");
    const token = String(req.query["hub.verify_token"] ?? "");
    const challenge = String(req.query["hub.challenge"] ?? "");
    if (mode === "subscribe" && config.WHATSAPP_VERIFY_TOKEN && token === config.WHATSAPP_VERIFY_TOKEN) {
      res.type("text/plain").send(challenge);
      return;
    }
    res.status(403).json({ error: "WhatsApp verification failed" });
  });
  app.post("/api/webhooks/whatsapp", async (req, res) => {
    const raw = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.alloc(0);
    if (config.WHATSAPP_APP_SECRET) {
      if (!verifyWhatsAppSignature(raw, req.headers["x-hub-signature-256"], config.WHATSAPP_APP_SECRET))
        throw new Problem("invalid WhatsApp signature", 401);
    } else if (config.NODE_ENV === "production") {
      throw new Problem("WhatsApp webhook secret is not configured", 503);
    }
    if (!(await extensionActive(db, "whatsapp"))) {
      res.json({ ok: true, received: 0, accepted: 0, ignored: true, reason: "WhatsApp extension is inactive" });
      return;
    }
    const messages = parseWhatsAppWebhook(req.body);
    let accepted = 0;
    for (const message of messages) {
      const caseId = await ingestWhatsAppMessage(db, message, { floor: config.WHATSAPP_FLOOR, actor: "whatsapp" });
      if (caseId) accepted++;
    }
    res.json({ ok: true, received: messages.length, accepted });
  });

  // CSRF: browsers cannot set this header cross-site, and the Origin must match when present.
  app.use("/api", (req, _res, next) => {
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      if (req.headers["x-office"] !== "1") {
        if (origin) {
          const expected = new URL(config.APP_ORIGIN);
          const actual = new URL(origin);
          const isLocalMatch = (expected.hostname === "localhost" || expected.hostname === "127.0.0.1") &&
                               (actual.hostname === "localhost" || actual.hostname === "127.0.0.1") &&
                               expected.port === actual.port;
          if (!isLocalMatch && origin !== expected.origin) throw new Problem("request blocked", 403);
        } else {
          throw new Problem("request blocked", 403);
        }
      }
    }
    next();
  });

  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false });
  app.post("/api/login", limiter, async (req, res) => {
    const { email, password } = z.object({ email: z.string().max(190), password: z.string().max(200) }).parse(req.body);
    const value = await login(db, email, password);
    if (!value) throw new Problem("wrong email or password", 401);
    setSessionCookie(res, value, secure).json({ ok: true });
  });

  // QR, Google/Microsoft and generic OIDC sign-in. These run before the session check.
  app.use("/api/auth", authRoutes(db, config));

  app.use("/api", async (req, res, next) => {
    if (isOAuthCallback(req)) return next();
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

  app.get("/api/report-snapshots", async (_req, res) => {
    const u = me(res);
    res.json(await rows(db, "SELECT id,title,department,floor,created_at createdAt FROM report_snapshots WHERE created_by=? ORDER BY id DESC LIMIT 50", [u.id]));
  });
  app.post("/api/report-snapshots", async (req, res) => {
    const u = me(res);
    const body = z.object({ title: z.string().trim().min(1).max(120), department: z.string().trim().max(80).default("*"), floor: z.string().trim().max(80).default("*"), payload: z.record(z.string(), z.unknown()) }).parse(req.body);
    const result = await exec(db, "INSERT INTO report_snapshots(title,department,floor,payload,created_by) VALUES(?,?,?,?,?)", [body.title, body.department, body.floor, JSON.stringify(body.payload), u.id]);
    res.status(201).json({ ok: true, id: result.insertId });
  });

  app.get("/api/reports/export.csv", async (_req, res) => {
    const u = me(res);
    const [where, args] = scope(u);
    const grouped = await rows<{ department: string; floor: string; total: number; done: number; failed: number; open: number }>(db,
      `SELECT k.department,k.floor,COUNT(*) total,SUM(k.status='done') done,SUM(k.status='failed') failed,SUM(k.status IN ('queued','running')) open
       FROM cases k WHERE ${where} GROUP BY k.department,k.floor ORDER BY k.department,k.floor`, args);
    const csv = ["Department,Floor,Cases,Completed,Open,Failed,Completion rate", ...grouped.map((r) => {
      const total = Number(r.total ?? 0);
      return [r.department, r.floor, total, Number(r.done ?? 0), Number(r.open ?? 0), Number(r.failed ?? 0), total ? `${Math.round(Number(r.done ?? 0) / total * 100)}%` : "0%"]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",");
    })].join("\n");
    res.type("text/csv").setHeader("Content-Disposition", `attachment; filename="department-floor-report.csv"`).send(csv);
  });

  app.get("/api/glb-files", async (_req, res) => {
    const glbDir = join(process.cwd(), "glb");
    if (!existsSync(glbDir)) return res.json([]);
    const files = readdirSync(glbDir).filter((f) => f.toLowerCase().endsWith(".glb")).map((f) => ({ name: f, path: `/glb/${f}` }));
    res.json(files);
  });
  app.post("/api/glb-upload", documentUpload.single("file"), async (req, res) => {
    const u = me(res);
    if (u.role !== "admin") throw new Problem("admins only", 403);
    const file = req.file;
    if (!file) throw new Problem("no file uploaded");
    const glbDir = join(process.cwd(), "glb");
    mkdirSync(glbDir, { recursive: true });
    const cleanName = file.originalname.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
    const targetPath = join(glbDir, cleanName);
    writeFileSync(targetPath, file.buffer);
    res.status(201).json({ ok: true, name: cleanName, path: `/glb/${cleanName}` });
  });

  app.get("/api/reports", async (_req, res) => {
    const u = me(res);
    const [where, args] = scope(u);
    const count = (value: unknown) => Number(value ?? 0);
    const rate = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);
    const [caseSummary] = await rows<{ total: number; queued: number; running: number; done: number; failed: number; avg_seconds: number | null }>(db,
      `SELECT COUNT(*) total, SUM(k.status='queued') queued, SUM(k.status='running') running,
        SUM(k.status='done') done, SUM(k.status='failed') failed,
        AVG(CASE WHEN k.status='done' THEN MAX(0, (julianday(k.updated_at) - julianday(k.created_at)) * 86400) END) avg_seconds
       FROM cases k WHERE ${where}`, args);
    const [actionSummary] = await rows<{ total: number; done: number; pending: number; problems: number }>(db,
      `SELECT COUNT(*) total, SUM(a.status='done') done, SUM(a.status='pending') pending,
        SUM(a.status IN ('blocked','failed','unknown')) problems
       FROM actions a JOIN cases k ON k.id=a.case_id WHERE ${where}`, args);
    const agentConds: string[] = [];
    const agentArgs: unknown[] = [];
    if (u.role !== "admin") {
      if (u.floor !== "*") { agentConds.push("level IN ('*',?)"); agentArgs.push(u.floor); }
      if (u.department !== "*") { agentConds.push("department=?"); agentArgs.push(u.department); }
    }
    const agentWhereSql = agentConds.length ? agentConds.join(" AND ") : "1=1";
    const [agentSummary] = await rows<{ total: number; active: number }>(db,
      `SELECT COUNT(*) total, SUM(active=1) active FROM agents WHERE ${agentWhereSql}`, agentArgs);
    const [byDepartment, byWorkflow, byLocation, byAgent] = await Promise.all([
      rows<{ department: string; total: number; done: number; failed: number; open: number }>(db,
        `SELECT k.department, COUNT(*) total, SUM(k.status='done') done, SUM(k.status='failed') failed,
          SUM(k.status IN ('queued','running')) open
         FROM cases k WHERE ${where} GROUP BY k.department ORDER BY total DESC`, args),
      rows<{ workflow: string; total: number; done: number; failed: number; open: number }>(db,
        `SELECT k.workflow, COUNT(*) total, SUM(k.status='done') done, SUM(k.status='failed') failed,
          SUM(k.status IN ('queued','running')) open
         FROM cases k WHERE ${where} GROUP BY k.workflow ORDER BY total DESC`, args),
      rows<{ floor: string; name: string; total: number; done: number; failed: number; open: number }>(db,
        `SELECT k.floor, COALESCE(l.name, CASE WHEN k.floor='*' THEN 'All locations' ELSE k.floor END) name,
          COUNT(*) total, SUM(k.status='done') done, SUM(k.status='failed') failed,
          SUM(k.status IN ('queued','running')) open
         FROM cases k LEFT JOIN levels l ON l.code=k.floor WHERE ${where} GROUP BY k.floor, l.name ORDER BY total DESC`, args),
      rows<{ agent: string; actions: number; done: number; pending: number; problems: number }>(db,
        `SELECT a.agent, COUNT(*) actions, SUM(a.status='done') done, SUM(a.status='pending') pending,
          SUM(a.status IN ('blocked','failed','unknown')) problems
         FROM actions a JOIN cases k ON k.id=a.case_id WHERE ${where}
         GROUP BY a.agent ORDER BY actions DESC, a.agent`, args),
    ]);
    const total = count(caseSummary?.total), done = count(caseSummary?.done);
    res.json({
      kpis: {
        totalCases: total,
        queuedCases: count(caseSummary?.queued),
        runningCases: count(caseSummary?.running),
        doneCases: done,
        failedCases: count(caseSummary?.failed),
        completionRate: rate(done, total),
        avgResolutionSeconds: caseSummary?.avg_seconds == null ? null : Math.round(Number(caseSummary.avg_seconds)),
        waitingApproval: count(actionSummary?.pending),
        problems: count(actionSummary?.problems),
        totalActions: count(actionSummary?.total),
        doneActions: count(actionSummary?.done),
        activeAgents: count(agentSummary?.active),
        totalAgents: count(agentSummary?.total),
      },
      byDepartment: byDepartment.map((r) => ({ ...r, total: count(r.total), done: count(r.done), failed: count(r.failed), open: count(r.open), completionRate: rate(count(r.done), count(r.total)) })),
      byWorkflow: byWorkflow.map((r) => ({ ...r, total: count(r.total), done: count(r.done), failed: count(r.failed), open: count(r.open), completionRate: rate(count(r.done), count(r.total)) })),
      byLocation: byLocation.map((r) => ({ ...r, total: count(r.total), done: count(r.done), failed: count(r.failed), open: count(r.open), completionRate: rate(count(r.done), count(r.total)) })),
      byAgent: byAgent.map((r) => ({ ...r, actions: count(r.actions), done: count(r.done), pending: count(r.pending), problems: count(r.problems) })),
    });
  });

  const canSeeMoney = (u: Actor) => u.role === "admin" || u.department === "finance" || u.department === "*";

  app.get("/api/dashboard", async (_req, res) => {
    const u = me(res);
    const [where, args] = scope(u);
    const stopped = await isStopped(db);
    const [workers, cases, actions, departmentProgress, locationProgress, agentProgress] = await Promise.all([
      listWorkers(db, stopped),
      rows(db, `SELECT k.id,k.workflow,k.floor,k.status,k.updated_at FROM cases k WHERE ${where} ORDER BY k.updated_at DESC LIMIT 20`, args),
      rows(db, `SELECT a.id,a.case_id,a.agent,a.kind,a.status,a.updated_at FROM actions a JOIN cases k ON k.id=a.case_id
        WHERE a.status IN ('running','pending','approved') AND ${where} ORDER BY a.updated_at DESC LIMIT 20`, args),
      rows<{ department: string; total: number; done: number; active: number; failed: number }>(db,
        `SELECT k.department, COUNT(*) total, SUM(k.status='done') done, SUM(k.status IN ('queued','running')) active,
          SUM(k.status='failed') failed
         FROM cases k WHERE ${where} GROUP BY k.department ORDER BY total DESC`, args),
      rows<{ floor: string; name: string; total: number; done: number; active: number; failed: number }>(db,
        `SELECT k.floor, COALESCE(l.name, CASE WHEN k.floor='*' THEN 'All locations' ELSE k.floor END) name,
          COUNT(*) total, SUM(k.status='done') done, SUM(k.status IN ('queued','running')) active,
          SUM(k.status='failed') failed
         FROM cases k LEFT JOIN levels l ON l.code=k.floor WHERE ${where} GROUP BY k.floor, l.name ORDER BY total DESC`, args),
      rows<{ agent: string; title: string | null; department: string | null; total: number; running: number; pending: number; done: number; problems: number }>(db,
        `SELECT a.agent, g.title, g.department, COUNT(*) total, SUM(a.status='running') running,
          SUM(a.status='pending') pending, SUM(a.status='done') done,
          SUM(a.status IN ('blocked','failed','unknown')) problems
         FROM actions a JOIN cases k ON k.id=a.case_id LEFT JOIN agents g ON g.id=a.agent
         WHERE ${where} GROUP BY a.agent, g.title, g.department
         ORDER BY running DESC, pending DESC, total DESC LIMIT 20`, args),
    ]);
    const [summary] = await rows<{ queued: number; running: number; done: number; failed: number }>(db,
      `SELECT SUM(k.status='queued') queued, SUM(k.status='running') running, SUM(k.status='done') done, SUM(k.status='failed') failed
       FROM cases k WHERE ${where}`, args);
    const [waiting] = await rows<{ pending: number; problems: number }>(db,
      `SELECT SUM(a.status='pending') pending, SUM(a.status IN ('blocked','failed','unknown')) problems
       FROM actions a JOIN cases k ON k.id=a.case_id WHERE ${where}`, args);
    const money = canSeeMoney(u) ? await moneyFlow(db, where, args) : null;
    res.json({
      pending: Number(waiting?.pending ?? 0), problems: Number(waiting?.problems ?? 0),
      summary: { queued: Number(summary?.queued ?? 0), running: Number(summary?.running ?? 0), done: Number(summary?.done ?? 0), failed: Number(summary?.failed ?? 0) },
      cases, actions,
      departmentProgress: departmentProgress.map((r) => ({ ...r, total: Number(r.total ?? 0), done: Number(r.done ?? 0), active: Number(r.active ?? 0), failed: Number(r.failed ?? 0) })),
      locationProgress: locationProgress.map((r) => ({ ...r, total: Number(r.total ?? 0), done: Number(r.done ?? 0), active: Number(r.active ?? 0), failed: Number(r.failed ?? 0) })),
      agentProgress: agentProgress.map((r) => ({ ...r, total: Number(r.total ?? 0), running: Number(r.running ?? 0), pending: Number(r.pending ?? 0), done: Number(r.done ?? 0), problems: Number(r.problems ?? 0) })),
      workers,
      workerSummary: summarizeWorkers(workers),
      stopped,
      money,
    });
  });

  app.get("/api/documents", async (_req, res) => {
    const u = me(res);
    const conditions: string[] = [];
    const args: unknown[] = [];
    if (u.role === "staff") { conditions.push("(d.uploaded_by=? OR d.department=? OR d.department='*')"); args.push(u.id, u.department); }
    else if (u.role === "approver") {
      if (u.department !== "*") { conditions.push("d.department=?"); args.push(u.department); }
      if (u.floor !== "*") { conditions.push("d.floor=?"); args.push(u.floor); }
    }
    const whereDocuments = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    res.json(await rows(db, `SELECT d.id,d.name,d.mime_type mimeType,d.size,d.department,d.floor,d.case_id caseId,d.document_type documentType,d.created_at createdAt,u.email uploadedBy FROM documents d JOIN users u ON u.id=d.uploaded_by ${whereDocuments} ORDER BY d.id DESC`, args));
  });

  app.get("/api/documents/:id/download", async (req, res) => {
    const [document] = await rows<{ name: string; stored_name: string; mime_type: string }>(db, "SELECT name,stored_name,mime_type FROM documents WHERE id=?", [id.parse(req.params.id)]);
    if (!document) throw new Problem("document not found", 404);
    res.type(document.mime_type).setHeader("Content-Disposition", `attachment; filename="${basename(document.name).replaceAll('"', '')}"`).sendFile(join(documentDir, document.stored_name));
  });

  app.post("/api/documents", documentUpload.single("file"), async (req, res) => {
    const file = req.file;
    if (!file) throw new Problem("file is required", 400);
    const u = me(res);
    const body = z.object({ department: z.string().trim().min(1).max(80).default(u.department), floor: z.string().trim().min(1).max(80).default(u.floor), caseId: z.coerce.number().int().positive().optional(), documentType: z.string().trim().max(60).default("general") }).parse(req.body);
    if (u.role === "staff" && body.department !== u.department) throw new Problem("staff can only file documents in their department", 403);
    if (u.floor !== "*" && body.floor !== u.floor) throw new Problem("you can only file documents on your floor", 403);
    const storedName = `${randomUUID()}-${basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    await writeFile(join(documentDir, storedName), file.buffer);
    const result = await exec(db, "INSERT INTO documents(name,stored_name,mime_type,size,department,floor,case_id,document_type,uploaded_by) VALUES(?,?,?,?,?,?,?,?,?)", [file.originalname, storedName, file.mimetype || "application/octet-stream", file.size, body.department, body.floor, body.caseId ?? null, body.documentType, u.id]);
    res.status(201).json({ ok: true, id: result.insertId });
  });

  app.get("/api/accounting", async (_req, res) => {
    const u = me(res);
    if (!canSeeMoney(u)) throw new Problem("finance only", 403);
    const [where, args] = scope(u);
    res.json(await moneyFlow(db, where, args));
  });

  app.get("/api/runtime", async (_req, res) => {
    const [where, args] = scope(me(res));
    const stopped = await isStopped(db);
    const [workers, caseRows, actionRows, agentRows, levelRows] = await Promise.all([
      listWorkers(db, stopped),
      rows<{ department: string; floor: string; total: number; queued: number; running: number; done: number; failed: number }>(db,
        `SELECT k.department, k.floor, COUNT(*) total, SUM(k.status='queued') queued, SUM(k.status='running') running,
           SUM(k.status='done') done, SUM(k.status='failed') failed
         FROM cases k WHERE ${where} GROUP BY k.department, k.floor`, args),
      rows<{ department: string; agent: string; status: string; n: number }>(db,
        `SELECT k.department, a.agent, a.status, COUNT(*) n
         FROM actions a JOIN cases k ON k.id=a.case_id WHERE ${where}
         GROUP BY k.department, a.agent, a.status`, args),
      rows<{ id: string; title: string; department: string; level: string; active: number }>(db,
        "SELECT id,title,department,level,active FROM agents ORDER BY department, title"),
      rows<{ code: string; name: string }>(db, "SELECT code,name FROM levels"),
    ]);
    const num = (value: unknown) => Number(value ?? 0);

    interface DeptStat { department: string; total: number; queued: number; running: number; done: number; failed: number;
      pending: number; approved: number; runningActions: number; doneActions: number; problems: number; totalActions: number; completionRate?: number }
    interface AgentStat { agent: string; title: string | null; department: string; level: string | null; active: boolean;
      total: number; pending: number; approved: number; running: number; done: number; problems: number }
    const deptMap = new Map<string, DeptStat>();
    const getDept = (department: string) => {
      let d = deptMap.get(department);
      if (!d) {
        d = { department, total: 0, queued: 0, running: 0, done: 0, failed: 0,
          pending: 0, approved: 0, runningActions: 0, doneActions: 0, problems: 0, totalActions: 0 };
        deptMap.set(department, d);
      }
      return d;
    };
    const agentInfo = new Map(agentRows.map((a) => [a.id, a]));
    const agentMap = new Map<string, AgentStat>();
    const getAgent = (id: string) => {
      let a = agentMap.get(id);
      if (!a) {
        const info = agentInfo.get(id);
        a = { agent: id, title: info?.title ?? null, department: info?.department ?? "—", level: info?.level ?? null,
          active: info ? Boolean(info.active) : true, total: 0, pending: 0, approved: 0, running: 0, done: 0, problems: 0 };
        agentMap.set(id, a);
      }
      return a;
    };
    const caseTotals = { total: 0, queued: 0, running: 0, done: 0, failed: 0 };
    const floorMap = new Map<string, { floor: string; name: string; total: number; queued: number; running: number; done: number; failed: number }>();
    const levelNames = new Map(levelRows.map((l) => [l.code, l.name]));
    for (const row of caseRows) {
      const total = num(row.total), queued = num(row.queued), running = num(row.running), done = num(row.done), failed = num(row.failed);
      caseTotals.total += total; caseTotals.queued += queued; caseTotals.running += running; caseTotals.done += done; caseTotals.failed += failed;
      const d = getDept(row.department);
      d.total += total; d.queued += queued; d.running += running; d.done += done; d.failed += failed;
      let f = floorMap.get(row.floor);
      if (!f) {
        f = { floor: row.floor, name: row.floor === "*" ? "All locations" : levelNames.get(row.floor) ?? row.floor,
          total: 0, queued: 0, running: 0, done: 0, failed: 0 };
        floorMap.set(row.floor, f);
      }
      f.total += total; f.queued += queued; f.running += running; f.done += done; f.failed += failed;
    }
    const actionTotals = { pending: 0, approved: 0, running: 0, done: 0, problems: 0 };
    for (const row of actionRows) {
      const count = num(row.n);
      const d = getDept(row.department);
      const a = getAgent(row.agent);
      d.totalActions += count; a.total += count;
      if (row.status === "pending") { d.pending += count; a.pending += count; actionTotals.pending += count; }
      else if (row.status === "approved") { d.approved += count; a.approved += count; actionTotals.approved += count; }
      else if (row.status === "running") { d.runningActions += count; a.running += count; actionTotals.running += count; }
      else if (row.status === "done") { d.doneActions += count; a.done += count; actionTotals.done += count; }
      else if (row.status === "blocked" || row.status === "failed" || row.status === "unknown") {
        d.problems += count; a.problems += count; actionTotals.problems += count;
      }
    }
    const rate = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);
    const runningAgents = new Set(workers.filter((w) => w.online && w.currentAgent).map((w) => w.currentAgent!));
    res.json({
      workers,
      workerSummary: summarizeWorkers(workers),
      queues: {
        totalCases: caseTotals.total, queuedCases: caseTotals.queued, runningCases: caseTotals.running,
        doneCases: caseTotals.done, failedCases: caseTotals.failed,
        pendingApprovals: actionTotals.pending, approvedActions: actionTotals.approved,
        runningActions: actionTotals.running, doneActions: actionTotals.done, problems: actionTotals.problems,
      },
      byDepartment: [...deptMap.values()].filter((d) => d.total > 0 || d.totalActions > 0)
        .map((d) => ({ ...d, completionRate: rate(d.done, d.total) }))
        .sort((a, b) => b.running - a.running || b.queued - a.queued || b.total - a.total || a.department.localeCompare(b.department)),
      byFloor: [...floorMap.values()].map((f) => ({ ...f, completionRate: rate(f.done, f.total) }))
        .sort((a, b) => b.running - a.running || b.queued - a.queued || b.total - a.total),
      agents: [...agentMap.values()].filter((a) => a.total > 0 || runningAgents.has(a.agent))
        .sort((a, b) => b.running - a.running || b.pending - a.pending || b.approved - a.approved || b.total - a.total || a.agent.localeCompare(b.agent)),
      server: { node: process.version, platform: process.platform, pid: process.pid, uptimeSeconds: Math.round(process.uptime()) },
    });
  });

  app.get("/api/whatsapp", async (_req, res) => {
    const [where, args] = scope(me(res));
    const whatsappActive = await extensionActive(db, "whatsapp");
    const [messages, actions, caseSummary, actionSummary] = await Promise.all([
      rows<{ message_id: string; from_phone: string; sender_name: string; body: string; case_id: number | null;
        received_at: string; case_status: string | null; floor: string | null }>(db,
        `SELECT w.message_id,w.from_phone,w.sender_name,w.body,w.case_id,w.received_at,k.status case_status,k.floor
         FROM whatsapp_messages w JOIN cases k ON k.id=w.case_id WHERE ${where}
         ORDER BY w.received_at DESC, w.message_id DESC LIMIT 100`, args),
      rows<{ id: number; case_id: number; agent: string; kind: string; status: string; note: string | null; payload: string; updated_at: string }>(db,
        `SELECT a.id,a.case_id,a.agent,a.kind,a.status,a.note,a.payload,a.updated_at
         FROM actions a JOIN cases k ON k.id=a.case_id WHERE k.workflow='whatsapp_report' AND ${where}
         ORDER BY a.id DESC LIMIT 50`, args),
      rows<{ total: number; queued: number | null; running: number | null; done: number | null; failed: number | null }>(db,
        `SELECT COUNT(*) total, SUM(k.status='queued') queued, SUM(k.status='running') running,
           SUM(k.status='done') done, SUM(k.status='failed') failed
         FROM cases k WHERE k.workflow='whatsapp_report' AND ${where}`, args),
      rows<{ waiting: number | null; problems: number | null; replies: number | null }>(db,
        `SELECT SUM(a.status='pending') waiting, SUM(a.status IN ('blocked','failed','unknown')) problems,
           SUM(a.status='done' AND a.kind='send_whatsapp') replies
         FROM actions a JOIN cases k ON k.id=a.case_id WHERE k.workflow='whatsapp_report' AND ${where}`, args),
    ]);
    const n = (value: unknown) => Number(value ?? 0);
    const cs = caseSummary[0], as = actionSummary[0];
    const base = config.APP_ORIGIN.replace(/\/+$/, "");
    res.json({
      status: {
        webhookPath: "/api/webhooks/whatsapp",
        webhookUrl: `${base}/api/webhooks/whatsapp`,
        extensionActive: whatsappActive,
        verifyTokenConfigured: Boolean(config.WHATSAPP_VERIFY_TOKEN),
        appSecretConfigured: Boolean(config.WHATSAPP_APP_SECRET),
        accessTokenConfigured: Boolean(config.WHATSAPP_TOKEN),
        phoneNumberIdConfigured: Boolean(config.WHATSAPP_PHONE_NUMBER_ID),
        phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID ?? null,
        floor: config.WHATSAPP_FLOOR,
        environment: config.NODE_ENV,
        replyNeedsApproval: true,
      },
      summary: {
        total: n(cs?.total), queued: n(cs?.queued), running: n(cs?.running), done: n(cs?.done), failed: n(cs?.failed),
        waitingApproval: n(as?.waiting), problems: n(as?.problems), repliesSent: n(as?.replies),
      },
      messages: messages.map((m) => ({
        messageId: m.message_id, from: m.from_phone, name: m.sender_name, body: m.body,
        caseId: m.case_id, caseStatus: m.case_status, floor: m.floor, at: m.received_at,
      })),
      actions: actions.map((a) => {
        const payload = json<{ body?: string; to?: string }>(a.payload);
        return { id: a.id, caseId: a.case_id, agent: a.agent, kind: a.kind, status: a.status, note: a.note,
          to: payload.to ?? null, preview: (payload.body ?? "").slice(0, 220), at: a.updated_at };
      }),
    });
  });

  app.post("/api/whatsapp/simulate", async (req, res) => {
    const u = me(res);
    if (u.role === "staff") throw new Problem("only an admin or approver can simulate a WhatsApp report", 403);
    if (!(await extensionActive(db, "whatsapp"))) throw new Problem("WhatsApp extension is inactive in Settings → Integrations", 403);
    const body = z.object({
      from: z.string().trim().min(5).max(30).regex(/^\+?[0-9][0-9 ()-]{4,29}$/, "enter a phone number"),
      name: z.string().trim().max(80).default(""),
      message: z.string().trim().min(1).max(4000),
      floor: z.string().trim().max(40).optional(),
    }).parse(req.body);
    let floor = config.WHATSAPP_FLOOR;
    if (body.floor) {
      if (u.floor !== "*" && body.floor !== u.floor) throw new Problem("you can only create reports on your floor", 403);
      if (!(await levelExists(db, body.floor))) throw new Problem("level not found");
      floor = body.floor;
    }
    const caseId = await ingestWhatsAppMessage(db,
      { messageId: `sim-${randomUUID()}`, from: body.from, name: body.name, body: body.message },
      { floor, actor: u.email });
    res.status(201).json({ ok: true, caseId });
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
  app.post("/api/actions/:id/dismiss", async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(1).max(500) }).parse(req.body);
    await dismiss(db, me(res), id.parse(req.params.id), reason);
    res.json({ ok: true });
  });

  app.use("/api", orgRoutes(db, config));
  app.use("/api", overviewRoutes(db, config));
  app.use("/api", settingsRoutes(db, config));
  app.use("/api", extensionRoutes(db, config));
  app.use("/api", aiProviderRoutes(db, config));
  app.use("/api", skillCollectionRoutes(db, config));
  // Read-only Telegram feed (messages + agent actions). It only reads the
  // database, so it stays in the main server like /api/whatsapp instead of
  // being proxied to the background extension service.
  app.use("/api/telegram", createTelegramExtensionApiRouter(db, config));

  app.use(EXTENSION_PREFIXES, (req, res, next) => {
    if (!isOAuthCallback(req)) admin(res);
    next();
  });

  if (config.NODE_ENV === "test") {
    // Unit tests mount the routers in-process; the real server proxies to the
    // dedicated background extension service (src/extensionService.ts).
    app.use("/api/whatsapp-ext", createWhatsAppExtensionRouter(db, config));
    app.use("/api/telegram-ext", createTelegramExtensionRouter(db, config));
    app.use("/api/discord-ext", createDiscordExtensionRouter(db, config));
    app.use("/api/threads-ext", createThreadsExtensionRouter(db, config));
    app.use("/api/x-ext", createXExtensionRouter(db, config));
    app.use("/api/linkedin-ext", createLinkedInExtensionRouter(db, config));
    app.use("/api/web-ext", createWebExtensionRouter(db, config));
  } else {
    for (const prefix of EXTENSION_PREFIXES) {
      app.use(prefix, (req, res) => {
        void proxyToExtensionService(req, res, config, db);
      });
    }
  }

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
  app.use("/glb", express.static(join(process.cwd(), "glb")));
  app.use("/glb", express.static(join(process.cwd(), "..", "glb")));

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
