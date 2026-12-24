/** Levels, departments, agents, projects and tasks. */
import express, { type Request, type Response } from "express";
import { z } from "zod";
import { audit, exec, json, marks, rows, tx, type Conn, type Db } from "./db.js";
import type { Config } from "./config.js";
import { demote, loadAgent, openTask, Problem, promote, type Actor } from "./engine.js";
import { planProject } from "./planner.js";
import { EMAIL_KINDS, HIRE_TEMPLATES, KINDS, MONEY_KINDS, RECIPIENT_KINDS, TASK_KINDS, type Kind } from "./office.js";

const id = z.coerce.number().int().positive();
const name = z.string().trim().min(1).max(60);
const level = z.string().max(40);
const kinds = z.array(z.enum(KINDS as [Kind, ...Kind[]])).min(1);
const project = z.object({
  name, description: z.string().trim().max(2000).default(""),
  status: z.enum(["planned", "active", "on_hold", "done"]).default("planned"),
  due: z.union([z.iso.date(), z.literal("")]).default(""),
});
const task = z.object({
  title: z.string().trim().min(1).max(150), details: z.string().trim().max(5000).default(""),
  agent: z.string().max(60), kind: z.enum(TASK_KINDS as [Kind, ...Kind[]]),
  recipient: z.string().trim().max(120).default(""),
});
const telegramRecipient = /^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?\d{5,20})$/;
const discordChannel = /^\d{5,25}$/;
const socialChannel = /^[a-z0-9][a-z0-9_-]{0,39}$/;

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
export const sees = (u: Actor, lvl: string, department: string) =>
  u.role === "admin" || ((u.floor === "*" || u.floor === lvl) && (u.department === "*" || u.department === department));

export const levelExists = async (db: Conn, code: string) => (await rows(db, "SELECT 1 FROM levels WHERE code=?", [code])).length > 0;

interface Dept { id: number; level: string; key: string; name: string }
interface ProjectRow { id: number; department_id: number; name: string; description: string; status: string; level: string; key: string }

export function orgRoutes(db: Db, config: Config) {
  const router = express.Router();
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => { if (me(res).role !== "admin") throw new Problem("admins only", 403); return me(res); };
  const manager = (res: Response) => { if (me(res).role === "staff") throw new Problem("only an admin or approver can do this", 403); };

  /** The project, only if this person may see it. */
  async function findProject(c: Conn, user: Actor, value: unknown): Promise<ProjectRow> {
    const [p] = await rows<ProjectRow>(c, `SELECT p.id,p.department_id,p.name,p.description,p.status,d.level,d.key FROM projects p
      JOIN departments d ON d.id=p.department_id WHERE p.id=?`, [id.parse(value)]);
    if (!p || !sees(user, p.level, p.key)) throw new Problem("project not found", 404);
    return p;
  }

  /** The agent must work in this department and level, be switched on, and be allowed this work. */
  async function checkAssignment(c: Conn, p: ProjectRow, agent: string, kind: Kind) {
    const [a] = await rows(c, "SELECT 1 FROM agents WHERE id=? AND department=? AND level IN ('*',?) AND active=1", [agent, p.key, p.level]);
    if (!a) throw new Problem("this agent is not in this department, or is switched off");
    if (!(await loadAgent(c, agent)).may.includes(kind)) throw new Problem("this agent is not allowed to do that kind of work");
  }

  // ---- Building: levels and departments ----
  router.get("/org", async (_req, res) => {
    const u = me(res);
    const levels = await rows<{ code: string; name: string }>(db, "SELECT code,name FROM levels ORDER BY CAST(code AS INTEGER), code");
    const departments = await rows<Dept & { projects: number; open: number; agents: number }>(db, `SELECT d.id,d.level,d.key,d.name,
      (SELECT COUNT(*) FROM projects p WHERE p.department_id=d.id) projects,
      (SELECT COUNT(*) FROM projects p WHERE p.department_id=d.id AND p.status<>'done') open,
      (SELECT COUNT(*) FROM agents a WHERE a.department=d.key AND a.level IN ('*',d.level) AND a.active=1) agents
      FROM departments d ORDER BY d.name`);
    res.json(levels.filter((l) => u.role === "admin" || u.floor === "*" || u.floor === l.code)
      .map((l) => ({ ...l, departments: departments.filter((d) => d.level === l.code && sees(u, d.level, d.key)) })));
  });

  router.post("/levels", async (req, res) => {
    const user = admin(res);
    const body = z.object({ name }).parse(req.body);
    const code = await tx(db, async (c) => {
      const [max] = await rows<{ n: number | null }>(c, "SELECT MAX(CAST(code AS INTEGER)) n FROM levels");
      const next = String((max?.n ?? 0) + 1);
      await exec(c, "INSERT INTO levels VALUES(?,?)", [next, body.name]);
      await audit(c, null, user.email, "level_added", { code: next, name: body.name });
      return next;
    });
    res.status(201).json({ code });
  });
  router.post("/levels/:code", async (req, res) => {
    admin(res);
    const done = await exec(db, "UPDATE levels SET name=? WHERE code=?", [name.parse(req.body.name), req.params.code]);
    if (!done.affectedRows) throw new Problem("level not found", 404);
    res.json({ ok: true });
  });
  router.post("/levels/:code/delete", async (req, res) => {
    const user = admin(res);
    const code = level.parse(req.params.code);
    await tx(db, async (c) => {
      for (const [sql, what] of [["SELECT 1 FROM departments WHERE level=?", "departments"], ["SELECT 1 FROM users WHERE floor=?", "users"],
        ["SELECT 1 FROM agents WHERE level=?", "agents"], ["SELECT 1 FROM cases WHERE floor=?", "cases in its history"]] as const)
        if ((await rows(c, sql, [code])).length) throw new Problem(`this level still has ${what}, so it cannot be deleted`, 409);
      await exec(c, "DELETE FROM levels WHERE code=?", [code]);
      await audit(c, null, user.email, "level_deleted", { code });
    });
    res.json({ ok: true });
  });

  router.post("/departments", async (req, res) => {
    const user = admin(res);
    const body = z.object({ level, name }).parse(req.body);
    await tx(db, async (c) => {
      if (!(await levelExists(c, body.level))) throw new Problem("level not found", 404);
      // The same name on another level means the same team, so it keeps the same key.
      const [same] = await rows<{ key: string }>(c, "SELECT key FROM departments WHERE lower(name)=lower(?)", [body.name]);
      let key = same?.key;
      if (!key) {
        const base = slug(body.name) || "department";
        key = base;
        for (let n = 2; (await rows(c, "SELECT 1 FROM departments WHERE key=?", [key])).length; n++) key = `${base}-${n}`;
      }
      if ((await rows(c, "SELECT 1 FROM departments WHERE level=? AND key=?", [body.level, key])).length)
        throw new Problem("this level already has that department", 409);
      await exec(c, "INSERT INTO departments(level,key,name) VALUES(?,?,?)", [body.level, key, body.name]);
      await audit(c, null, user.email, "department_added", { ...body, key });
    });
    res.status(201).json({ ok: true });
  });
  router.post("/departments/:id/delete", async (req, res) => {
    const user = admin(res);
    const departmentId = id.parse(req.params.id);
    await tx(db, async (c) => {
      if ((await rows(c, "SELECT 1 FROM projects WHERE department_id=?", [departmentId])).length)
        throw new Problem("this department still has projects, so it cannot be deleted", 409);
      const done = await exec(c, "DELETE FROM departments WHERE id=?", [departmentId]);
      if (!done.affectedRows) throw new Problem("department not found", 404);
      await audit(c, null, user.email, "department_deleted", { departmentId });
    });
    res.json({ ok: true });
  });

  // ---- Projects and tasks ----
  router.get("/projects", async (_req, res) => {
    const found = await rows<{ level: string; department: string }>(db, `SELECT p.id,p.name,p.description,p.status,p.due,
      p.department_id, d.name department_name, d.key department, d.level,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id) tasks,
      (SELECT COUNT(*) FROM tasks t JOIN cases k ON k.id=t.case_id WHERE t.project_id=p.id AND k.status='done'
        AND NOT EXISTS(SELECT 1 FROM actions a WHERE a.case_id=k.id AND a.status<>'done')) finished
      FROM projects p JOIN departments d ON d.id=p.department_id ORDER BY p.status='done', p.id DESC`);
    res.json(found.filter((p) => sees(me(res), p.level, p.department)));
  });
  router.post("/projects", async (req, res) => {
    manager(res);
    const user = me(res);
    const body = project.extend({ department_id: id }).parse(req.body);
    const projectId = await tx(db, async (c) => {
      const [d] = await rows<Dept>(c, "SELECT * FROM departments WHERE id=?", [body.department_id]);
      if (!d || !sees(user, d.level, d.key)) throw new Problem("department not found", 404);
      const { insertId } = await exec(c, "INSERT INTO projects(department_id,name,description,status,due,created_by) VALUES(?,?,?,?,?,?)",
        [d.id, body.name, body.description, body.status, body.due, user.id]);
      await audit(c, null, user.email, "project_added", { projectId: insertId, name: body.name });
      return insertId;
    });
    res.status(201).json({ id: projectId });
  });
  router.post("/projects/:id", async (req, res) => {
    manager(res);
    const p = await findProject(db, me(res), req.params.id);
    const { status } = z.object({ status: z.enum(["planned", "active", "on_hold", "done"]) }).parse(req.body);
    await exec(db, "UPDATE projects SET status=? WHERE id=?", [status, p.id]);
    await audit(db, null, me(res).email, "project_status", { projectId: p.id, status });
    res.json({ ok: true });
  });
  router.post("/projects/:id/delete", async (req, res) => {
    manager(res);
    await tx(db, async (c) => {
      const p = await findProject(c, me(res), req.params.id);
      if ((await rows(c, "SELECT 1 FROM tasks WHERE project_id=? AND case_id IS NOT NULL", [p.id])).length)
        throw new Problem("agents already worked on this project: mark it done instead", 409);
      await exec(c, "DELETE FROM projects WHERE id=?", [p.id]);
      await audit(c, null, me(res).email, "project_deleted", { projectId: p.id, name: p.name });
    });
    res.json({ ok: true });
  });

  router.get("/projects/:id/tasks", async (req, res) => {
    const p = await findProject(db, me(res), req.params.id);
    res.json(await rows(db, `SELECT t.id,t.title,t.details,t.agent,g.title agent_title,t.kind,t.recipient,t.case_id,t.proposed,
      k.status case_status, (SELECT a.status FROM actions a WHERE a.case_id=t.case_id ORDER BY a.id DESC LIMIT 1) action_status
      FROM tasks t LEFT JOIN cases k ON k.id=t.case_id LEFT JOIN agents g ON g.id=t.agent WHERE t.project_id=? ORDER BY t.id`, [p.id]));
  });
  router.post("/projects/:id/tasks", async (req, res) => {
    const user = me(res);
    const body = task.parse(req.body);
    if (EMAIL_KINDS.includes(body.kind) && !z.email().safeParse(body.recipient).success)
      throw new Problem("an email task needs a recipient address");
    if (body.kind === "send_telegram" && !telegramRecipient.test(body.recipient))
      throw new Problem("a Telegram task needs a chat id or @channel");
    if (body.kind === "send_discord" && !discordChannel.test(body.recipient))
      throw new Problem("a Discord task needs a numeric channel id");
    if (body.kind === "send_social" && !socialChannel.test(body.recipient))
      throw new Problem("a social task needs one channel key from Settings");
    await tx(db, async (c) => {
      const p = await findProject(c, user, req.params.id);
      await checkAssignment(c, p, body.agent, body.kind);
      await exec(c, "INSERT INTO tasks(project_id,title,details,agent,kind,recipient,created_by) VALUES(?,?,?,?,?,?,?)",
        [p.id, body.title, body.details, body.agent, body.kind, RECIPIENT_KINDS.includes(body.kind) ? body.recipient : "", user.id]);
    });
    res.status(201).json({ ok: true });
  });

  interface TaskRow { id: number; project_id: number; title: string; details: string; agent: string; kind: Kind; recipient: string; case_id: number | null; created_by: number; proposed: number }
  async function findTask(c: Conn, user: Actor, value: unknown) {
    const [t] = await rows<TaskRow>(c, "SELECT * FROM tasks WHERE id=?", [id.parse(value)]);
    if (!t) throw new Problem("task not found", 404);
    return { t, p: await findProject(c, user, t.project_id) };
  }
  /** Opens the case for one task. Suggested tasks must be accepted first. */
  async function startTask(c: Conn, user: Actor, t: TaskRow, p: ProjectRow) {
    if (t.case_id) throw new Problem("this task was already given to the agent", 409);
    if (t.proposed) throw new Problem("accept the manager's suggestion first", 409);
    await checkAssignment(c, p, t.agent, t.kind);
    const newCase = await openTask(c, { project: p.name, title: t.title, details: t.details, agent: t.agent, kind: t.kind, to: t.recipient },
      p.key, p.level, user);
    await exec(c, "UPDATE tasks SET case_id=? WHERE id=?", [newCase, t.id]);
    await exec(c, "UPDATE projects SET status='active' WHERE id=? AND status='planned'", [p.id]);
    return newCase;
  }
  router.post("/tasks/:id/run", async (req, res) => {
    const user = me(res);
    const caseId = await tx(db, async (c) => {
      const { t, p } = await findTask(c, user, req.params.id);
      return startTask(c, user, t, p);
    });
    res.status(201).json({ caseId });
  });
  router.post("/tasks/:id/accept", async (req, res) => {
    manager(res);
    const { t } = await findTask(db, me(res), req.params.id);
    await exec(db, "UPDATE tasks SET proposed=0 WHERE id=? AND case_id IS NULL", [t.id]);
    res.json({ ok: true });
  });

  // ---- Manager: plan a project, accept or drop the suggestions, run everything ----
  router.post("/projects/:id/plan", async (req, res) => {
    manager(res);
    const p = await findProject(db, me(res), req.params.id);
    res.status(201).json({ tasks: await planProject(db, config, me(res), p) });
  });
  router.post("/projects/:id/accept", async (req, res) => {
    manager(res);
    const p = await findProject(db, me(res), req.params.id);
    const done = await exec(db, "UPDATE tasks SET proposed=0 WHERE project_id=? AND proposed=1 AND case_id IS NULL", [p.id]);
    await audit(db, null, me(res).email, "plan_accepted", { projectId: p.id, tasks: done.affectedRows });
    res.json({ accepted: done.affectedRows });
  });
  router.post("/projects/:id/discard", async (req, res) => {
    manager(res);
    const p = await findProject(db, me(res), req.params.id);
    const done = await exec(db, "DELETE FROM tasks WHERE project_id=? AND proposed=1 AND case_id IS NULL", [p.id]);
    res.json({ discarded: done.affectedRows });
  });
  router.post("/projects/:id/run", async (req, res) => {
    const user = me(res);
    const result = await tx(db, async (c) => {
      const p = await findProject(c, user, req.params.id);
      const todo = await rows<TaskRow>(c, "SELECT * FROM tasks WHERE project_id=? AND case_id IS NULL AND proposed=0 ORDER BY id", [p.id]);
      let started = 0;
      const skipped: string[] = [];
      for (const t of todo) {
        // A switched-off agent skips its task instead of stopping the whole project.
        try { await startTask(c, user, t, p); started++; }
        catch (e) { if (!(e instanceof Problem)) throw e; skipped.push(t.title); }
      }
      await audit(c, null, user.email, "project_run", { projectId: p.id, started, skipped });
      return { started, skipped };
    });
    res.json(result);
  });
  router.post("/tasks/:id/delete", async (req, res) => {
    const user = me(res);
    await tx(db, async (c) => {
      const { t } = await findTask(c, user, req.params.id);
      if (user.role === "staff" && t.created_by !== user.id) throw new Problem("you can only delete your own tasks", 403);
      if (t.case_id) throw new Problem("this task has history, so it cannot be deleted", 409);
      await exec(c, "DELETE FROM tasks WHERE id=?", [t.id]);
    });
    res.json({ ok: true });
  });

  // ---- Agents ----
  router.get("/agent-templates", async (_res, res) => {
    admin(res);
    res.json(HIRE_TEMPLATES);
  });
  const agent = z.object({
    title: name, job: z.string().trim().min(1).max(1000),
    purpose: z.string().trim().max(300).default(""),
    department: z.string().max(40), level: level.default("*"),
    may: kinds, sensitive: z.boolean().default(false), active: z.boolean().default(true), manager: z.boolean().default(false),
    ai_provider: z.string().trim().toLowerCase().max(60).default(""), ai_model: z.string().trim().max(120).default(""),
    avatar_glb: z.string().max(250).default(""),
  });
  async function checkPlace(c: Conn, body: z.infer<typeof agent>) {
    if (!(await rows(c, "SELECT 1 FROM departments WHERE key=?", [body.department])).length) throw new Problem("department not found");
    if (body.level !== "*" && !(await levelExists(c, body.level))) throw new Problem("level not found");
    if (body.ai_provider) {
      const [provider] = await rows<{ key: string; model: string }>(c, "SELECT key,model FROM ai_providers WHERE key=?", [body.ai_provider]);
      if (!provider) throw new Problem("AI provider not found");
      body.ai_model = body.ai_model || provider.model;
    } else {
      body.ai_model = "";
    }
  }
  const values = (b: z.infer<typeof agent>) => [b.title, b.job, b.purpose, b.department, b.level, JSON.stringify(b.may),
    b.sensitive || b.may.some((k) => MONEY_KINDS.includes(k)) ? 1 : 0, b.active ? 1 : 0, b.manager ? 1 : 0, b.ai_provider, b.ai_model, b.avatar_glb];

  router.get("/agents", async (_req, res) => {
    const agents = await rows<{
      id: string; title: string; job: string; purpose: string; department: string; level: string;
      may: string; sensitive: number; active: number; builtin: number; is_manager: number;
      ai_provider: string; ai_model: string; ai_provider_label: string | null; ai_provider_active: number | null; avatar_glb?: string;
    }>(db, `SELECT a.*, p.label ai_provider_label, p.active ai_provider_active
      FROM agents a LEFT JOIN ai_providers p ON p.key=a.ai_provider
      ORDER BY a.department, a.title`);
    const trust = await rows<{ agent: string; kind: string; level: string; streak: number }>(db,
      `SELECT agent,kind,level,streak FROM agent_levels WHERE agent IN (${marks(agents)})`, agents.map((a) => a.id));
    res.json(agents.map((a) => ({ ...a, may: json<Kind[]>(a.may), sensitive: Boolean(a.sensitive), active: Boolean(a.active), builtin: Boolean(a.builtin), manager: Boolean(a.is_manager),
      ai_provider: a.ai_provider ?? "", ai_model: a.ai_model ?? "", avatar_glb: a.avatar_glb ?? "",
      ai_provider_label: a.ai_provider_label ?? "",
      ai_provider_active: a.ai_provider_active == null ? null : Boolean(a.ai_provider_active),
      trust: Object.fromEntries(trust.filter((t) => t.agent === a.id).map((t) => [t.kind, { level: t.level, streak: t.streak }])) })));
  });
  router.post("/agents", async (req, res) => {
    const user = admin(res);
    const body = agent.parse(req.body);
    await tx(db, async (c) => {
      await checkPlace(c, body);
      const base = slug(body.title) || "agent";
      let key = base;
      for (let n = 2; (await rows(c, "SELECT 1 FROM agents WHERE id=?", [key])).length; n++) key = `${base}-${n}`;
      await exec(c, "INSERT INTO agents(id,title,job,purpose,department,level,may,sensitive,active,is_manager,ai_provider,ai_model,avatar_glb) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", [key, ...values(body)]);
      await audit(c, null, user.email, "agent_added", { agent: key, ...body });
    });
    res.status(201).json({ ok: true });
  });
  router.post("/agents/:change", async (req: Request, res, next) => {
    const change = z.enum(["promote", "demote"]).safeParse(req.params.change);
    if (!change.success) return next();
    const user = admin(res);
    const body = z.object({ agent: z.string().max(60), kind: z.string().max(40) }).parse(req.body);
    await (change.data === "promote" ? promote : demote)(db, user, body.agent, body.kind);
    res.json({ ok: true });
  });
  router.post("/agents/:id", async (req, res) => {
    const user = admin(res);
    const body = agent.parse(req.body);
    await tx(db, async (c) => {
      const [old] = await rows<{ job: string; builtin: number; department: string; level: string }>(c, "SELECT * FROM agents WHERE id=?", [req.params.id]);
      if (!old) throw new Problem("agent not found", 404);
      await checkPlace(c, body);
      // The built-in workflows rely on these agents staying where they are.
      if (old.builtin && (body.level !== old.level || body.department !== old.department))
        throw new Problem("a built-in agent cannot be moved", 409);
      await exec(c, "UPDATE agents SET title=?, job=?, purpose=?, department=?, level=?, may=?, sensitive=?, active=?, is_manager=?, ai_provider=?, ai_model=?, avatar_glb=? WHERE id=?", [...values(body), req.params.id]);
      // New instructions mean the old track record no longer counts.
      if (old.job !== body.job)
        await exec(c, "UPDATE agent_levels SET level='trainee', streak=0, since=datetime('now') WHERE agent=?", [req.params.id]);
      await audit(c, null, user.email, "agent_changed", { agent: req.params.id, ...body });
    });
    res.json({ ok: true });
  });

  return router;
}
