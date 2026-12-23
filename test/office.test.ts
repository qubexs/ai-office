import type { AddressInfo } from "node:net";
import http from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { connector } from "../src/connectors.js";
import { connect, exec, migrate, rows } from "../src/db.js";
import { workOnce } from "../src/engine.js";
import { complete, isLocal } from "../src/gateway.js";
import { AGENTS } from "../src/office.js";
import { decide, review } from "../src/rules.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("set TEST_DATABASE_URL to an EMPTY database: the tests delete its tables");
const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: url, MODEL_MODE: "fake" });
const db = connect(url);
let base = "", server: ReturnType<ReturnType<typeof createApp>["listen"]>;
const PASSWORD = "correct-horse-battery";

async function client(email: string) {
  let cookie = "";
  const call = async (path: string, body?: object, headers: Record<string, string> = { "x-office": "1" }) => {
    const res = await fetch(base + path, { method: body ? "POST" : "GET", body: body && JSON.stringify(body),
      headers: { "content-type": "application/json", cookie, ...headers } });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return { status: res.status, body: (await res.json()) as any };
  };
  await call("/api/login", { email, password: PASSWORD });
  return call;
}
const work = async () => { while (await workOnce(db, config, connector(config))); };
const invoice = (no: string, total = "100.00") => ({ workflow: "invoice",
  input: { invoice_text: `Vendor: Acme\nInvoice No: ${no}\nPO: P-1\nTotal: RM ${total}` } });

beforeAll(async () => {
  await db.run("PRAGMA foreign_keys=OFF");
  for (const t of ["users", "sessions", "cases", "actions", "agent_levels", "purchase_orders", "posted_invoices", "audit_log", "settings",
    "tasks", "projects", "departments", "levels", "agents", "extensions", "social_channels", "ai_providers", "skill_collections",
    "whatsapp_messages", "whatsapp_outbox"])
    await db.run(`DROP TABLE IF EXISTS ${t}`);
  await db.run("PRAGMA foreign_keys=ON");
  await migrate(db);
  const hash = await hashPassword(PASSWORD);
  for (const [email, role, dept, floor] of [["admin@x.test", "admin", "*", "ground"], ["fin@x.test", "approver", "finance", "*"],
    ["ops@x.test", "approver", "admin", "*"], ["staff@x.test", "staff", "sales", "*"]])
    await exec(db, "INSERT INTO users(email,password_hash,role,department,floor) VALUES(?,?,?,?,?)", [email, hash, role, dept, floor]);
  await exec(db, "INSERT INTO purchase_orders VALUES('P-1','Acme',100)");
  server = createApp(db, config).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { server.close(); await db.end(); });
beforeEach(async () => { await db.run("UPDATE settings SET value='0'"); });

describe("rules", () => {
  it("keeps money with a person at every level", () => {
    expect(decide(AGENTS.invoices!, "post_entry", "senior", true, 1)).toBe("approve");
    expect(decide(AGENTS.invoices!, "send_email", "senior")).toBe("deny");
  });
  it("blocks two recipients and account numbers", () => {
    expect(review("draft_email", { to: "a@b.co, c@d.co", body: "hi" })).toHaveLength(1);
    expect(review("send_email", { to: "a@b.co", body: "pay 1234 5678 9012" })).toHaveLength(1);
  });
  it("accepts WhatsApp phone numbers and linked-device JIDs", () => {
    expect(review("send_whatsapp", { to: "+60123456789", body: "hi" })).toHaveLength(0);
    expect(review("send_whatsapp", { to: "31838642929788@lid", body: "hi" })).toHaveLength(0);
    expect(review("send_whatsapp", { to: "60123456789@c.us", body: "hi" })).toHaveLength(0);
    expect(review("send_whatsapp", { to: "not a number", body: "hi" })).toHaveLength(1);
  });
  it("knows which addresses are local", () => {
    expect(isLocal("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLocal("https://api.example.com/v1")).toBe(false);
    expect(isLocal("http://10.example.com/v1")).toBe(false);
  });
});

describe("office", () => {
  it("requires sign-in and the CSRF header", async () => {
    expect((await fetch(`${base}/api/me`)).status).toBe(401);
    const admin = await client("admin@x.test");
    expect((await admin("/api/stop", { stopped: true }, {})).status).toBe(403);
  });

  it("needs a second finance person, then posts once", async () => {
    const admin = await client("admin@x.test"), fin = await client("fin@x.test");
    await admin("/api/cases", invoice("I-1"));
    await work();
    const [action] = (await fin("/api/actions")).body;
    expect((await admin(`/api/actions/${action.id}/approve`, {})).status).toBe(403);
    expect((await fin(`/api/actions/${action.id}/approve`, {})).status).toBe(200);
    expect((await fin(`/api/actions/${action.id}/approve`, {})).status).toBe(409);
    await work();
    const [row] = await rows<{ status: string }>(db, "SELECT status FROM actions WHERE id=?", [action.id]);
    expect(row!.status).toBe("done");

    await admin("/api/cases", invoice("I-1"));
    await work();
    expect((await fin("/api/actions?view=problems")).body.at(-1).note).toContain("already posted");
  });

  it("blocks a wrong amount", async () => {
    const admin = await client("admin@x.test");
    const { body } = await admin("/api/cases", invoice("I-2", "900.00"));
    await work();
    const [row] = await rows<{ id: number; status: string }>(db, "SELECT id,status FROM actions WHERE case_id=?", [body.id]);
    expect(row!.status).toBe("blocked");
    const problems = (await admin("/api/actions?view=problems")).body;
    expect(problems.some((p: any) => p.id === row!.id)).toBe(true);
    expect((await admin(`/api/actions/${row!.id}/dismiss`, { reason: "Invoice amount does not match PO" })).status).toBe(200);
    expect((await admin("/api/actions?view=problems")).body.some((p: any) => p.id === row!.id)).toBe(false);
    expect((await admin(`/api/actions/${row!.id}/dismiss`, { reason: "Again" })).status).toBe(409);
  });

  it("hides other departments and other people's cases", async () => {
    const admin = await client("admin@x.test"), ops = await client("ops@x.test"), staff = await client("staff@x.test");
    const { body } = await admin("/api/cases", invoice("I-3"));
    await work();
    expect((await ops(`/api/cases/${body.id}/log`)).status).toBe(404);
    expect((await staff("/api/actions")).body).toEqual([]);
    const [a] = await rows<{ id: number }>(db, "SELECT id FROM actions WHERE case_id=?", [body.id]);
    expect((await ops(`/api/actions/${a!.id}/approve`, {})).status).toBe(404);
  });

  it("hands a closed deal to admin and finance, and resets the streak on edits", async () => {
    const admin = await client("admin@x.test"), ops = await client("ops@x.test");
    await admin("/api/cases", { workflow: "deal_closed", input: { client: "Acme", email: "a@example.com", scope: "books", due: "2027-01-15" } });
    await work();
    const made = await rows<{ workflow: string }>(db, "SELECT workflow FROM cases WHERE workflow IN ('onboarding','billing')");
    expect(made.map((m) => m.workflow).sort()).toEqual(["billing", "onboarding"]);
    const send = (await ops("/api/actions")).body.find((a: any) => a.kind === "send_email");
    expect((await ops(`/api/actions/${send.id}/approve`, { body: "Edited welcome." })).status).toBe(200);
    const [level] = await rows<{ streak: number }>(db, "SELECT streak FROM agent_levels WHERE agent='intake' AND kind='send_email'");
    expect(level!.streak).toBe(0);
  });

  it("retries a failed action once a person asks", async () => {
    const admin = await client("admin@x.test");
    const [a] = await rows<{ id: number }>(db, "SELECT id FROM actions WHERE status='done' LIMIT 1");
    expect((await admin(`/api/actions/${a!.id}/retry`, {})).status).toBe(409);
    await exec(db, "UPDATE actions SET status='failed' WHERE id=?", [a!.id]);
    expect((await admin(`/api/actions/${a!.id}/retry`, {})).status).toBe(200);
    await work();
    const [row] = await rows<{ status: string }>(db, "SELECT status FROM actions WHERE id=?", [a!.id]);
    expect(row!.status).toBe("done");
  });

  it("lets a floor admin approve office-wide actions", async () => {
    const admin = await client("admin@x.test"), fin = await client("fin@x.test");
    const { body } = await fin("/api/cases", invoice("I-5"));
    await work();
    const [action] = await rows<{ id: number }>(db, "SELECT id FROM actions WHERE case_id=? AND status='pending'", [body.id]);
    const [row] = await rows<{ floor: string }>(db, "SELECT floor FROM cases WHERE id=?", [body.id]);
    expect(row!.floor).toBe("*");
    expect((await admin(`/api/actions/${action!.id}/approve`, {})).status).toBe(200);
    await work();
    const [done] = await rows<{ status: string }>(db, "SELECT status FROM actions WHERE id=?", [action!.id]);
    expect(done!.status).toBe("done");
  });

  it("does nothing while stopped", async () => {
    const admin = await client("admin@x.test");
    await admin("/api/stop", { stopped: true });
    const { body } = await admin("/api/cases", invoice("I-4"));
    await work();
    const [row] = await rows<{ status: string }>(db, "SELECT status FROM cases WHERE id=?", [body.id]);
    expect(row!.status).toBe("queued");
  });

  describe("IT WhatsApp report flow", () => {
    it("seeds the IT team, plans an incoming report and closes it after the reply is approved", async () => {
      const admin = await client("admin@x.test");
      const ground = (await admin("/api/org")).body.find((l: any) => l.code === "ground");
      expect(ground.departments.some((d: any) => d.key === "it")).toBe(true);
      const agents = (await admin("/api/agents")).body.filter((a: any) => a.department === "it");
      expect(agents.map((a: any) => a.id).sort()).toEqual(["it_manager", "it_reply", "it_triage"]);
      expect(agents.find((a: any) => a.id === "it_manager").manager).toBe(true);

      const report = [
        "Nama : KJ Marwani",
        "Jabatan / Unit : Perubatan",
        "Lokasi : Wad 2",
        "No Ext / hp : 1132",
        "Aduan dan Gambar (jika ada) : Tak boleh ON. Cas X masuk",
      ].join("\n");
      const simulated = await admin("/api/whatsapp/simulate", { from: "+60123456789", name: "KJ Marwani", message: report });
      expect(simulated.status).toBe(201);
      const caseId = simulated.body.caseId;
      await work();

      const [row] = await rows<{ status: string; department: string; plan: string }>(db,
        "SELECT status,department,plan FROM cases WHERE id=?", [caseId]);
      expect(row!.status).toBe("done");
      expect(row!.department).toBe("it");
      expect(JSON.parse(row!.plan!).length).toBeGreaterThan(0);

      const actions = await rows<{ id: number; kind: string; status: string; payload: string }>(db,
        "SELECT id,kind,status,payload FROM actions WHERE case_id=? ORDER BY step_no", [caseId]);
      const reply = actions.find((a) => a.kind === "send_whatsapp");
      expect(reply).toBeTruthy();
      expect(reply!.status).toBe("pending");
      expect(JSON.parse(reply!.payload).to).toBe("+60123456789");

      expect((await admin(`/api/actions/${reply!.id}/approve`, {})).status).toBe(200);
      await work();
      const [done] = await rows<{ status: string; note: string }>(db,
        "SELECT status,note FROM actions WHERE id=?", [reply!.id]);
      expect(done!.status).toBe("done");
      expect(done!.note).toContain("recorded only");

      const whatsapp = (await admin("/api/whatsapp")).body;
      expect(whatsapp.messages.some((m: any) => m.caseId === caseId)).toBe(true);
      expect(whatsapp.actions.some((a: any) => a.id === reply!.id)).toBe(true);
    });
  });

  describe("manager agents", () => {
    let admin: Awaited<ReturnType<typeof client>>, staff: Awaited<ReturnType<typeof client>>;
    let project: { id: number }, tasks = "";
    beforeAll(async () => {
      admin = await client("admin@x.test"); staff = await client("staff@x.test");
      const { body: level } = await admin("/api/levels", { name: "Studio" });
      await admin("/api/departments", { level: level.code, name: "Marketing" });
      const dept = (await admin("/api/org")).body.find((l: any) => l.code === level.code).departments[0];
      await admin("/api/agents", { title: "Writer", job: "Write copy.", department: dept.key, may: ["draft_document", "send_email"] });
      project = (await admin("/api/projects", { name: "Launch", department_id: dept.id })).body;
      tasks = `/api/projects/${project.id}/tasks`;
    });

    it("needs a manager before it can plan", async () => {
      expect((await admin(`/api/projects/${project.id}/plan`, {})).status).toBe(409);
      expect((await staff(`/api/projects/${project.id}/plan`, {})).status).toBe(403);
    });

    it("plans safe work, holds it until accepted, then runs it all", async () => {
      const dept = (await admin("/api/projects")).body.find((p: any) => p.id === project.id).department;
      const boss = { title: "Marketing lead", job: "Plan work.", department: dept, may: ["create_task"], manager: true };
      expect((await admin("/api/agents", boss)).status).toBe(201);
      expect((await admin(`/api/projects/${project.id}/plan`, {})).status).toBe(201);
      const planned = (await admin(tasks)).body;
      expect(planned.length).toBe(2); // writer and manager each get one task
      expect(planned.every((t: any) => t.proposed === 1)).toBe(true);
      // Sending and recipient work is never planned, even for an agent allowed to send.
      expect(planned.map((t: any) => t.kind).sort()).toEqual(["create_task", "draft_document"]);

      // Suggestions cannot run until a person accepts.
      expect((await admin(`/api/tasks/${planned[0].id}/run`, {})).status).toBe(409);
      expect((await admin(`/api/projects/${project.id}/run`, {})).body.started).toBe(0);
      expect((await staff(`/api/projects/${project.id}/accept`, {})).status).toBe(403);
      expect((await admin(`/api/projects/${project.id}/accept`, {})).body.accepted).toBe(2);
      const run = (await admin(`/api/projects/${project.id}/run`, {})).body;
      expect(run.started).toBe(2);
      await work();
      expect((await admin(tasks)).body.every((t: any) => t.case_id)).toBe(true);
      // A new plan keeps work that already started and adds fresh suggestions only.
      expect((await admin(`/api/projects/${project.id}/plan`, {})).status).toBe(201);
      expect((await admin(tasks)).body.filter((t: any) => t.case_id).length).toBe(2);
    });

    it("skips a switched-off agent instead of stopping the project", async () => {
      await admin(`/api/projects/${project.id}/discard`, {});
      const writer = (await admin("/api/agents")).body.find((a: any) => a.title === "Writer");
      await admin(tasks, { title: "Write post", agent: writer.id, kind: "draft_document" });
      await admin(`/api/agents/${writer.id}`, { title: writer.title, job: writer.job, department: writer.department,
        level: writer.level, may: writer.may, manager: false, active: false });
      const run = (await admin(`/api/projects/${project.id}/run`, {})).body;
      expect(run).toEqual({ started: 0, skipped: ["Write post"] });
    });
  });

  describe("agent AI provider and skill collections", () => {
    it("assigns an AI provider and model to an agent and validates it", async () => {
      const admin = await client("admin@x.test");
      expect((await admin("/api/ai-providers", { key: "local_llm", label: "Local LLM", endpoint: "http://127.0.0.1:11434/v1",
        apiKey: "secret", model: "llama3", fallbackModel: "mistral", autoRoute: true, failover: true, isLocal: true, active: true })).status).toBe(201);
      const dept = (await admin("/api/org")).body.flatMap((l: any) => l.departments).find((d: any) => d.key === "communications");
      expect((await admin("/api/agents", { title: "Missing provider agent", job: "Test it.", department: dept.key,
        may: ["draft_document"], ai_provider: "not_a_provider" })).status).toBe(400);
      expect((await admin("/api/agents", { title: "Local Writer", job: "Write approved updates.", purpose: "Test local routing",
        department: dept.key, may: ["draft_document"], ai_provider: "local_llm" })).status).toBe(201);
      let agent = (await admin("/api/agents")).body.find((a: any) => a.title === "Local Writer");
      expect(agent.ai_provider).toBe("local_llm");
      expect(agent.ai_model).toBe("llama3");
      expect(agent.ai_provider_label).toBe("Local LLM");
      expect(agent.ai_provider_active).toBe(true);

      const edit = (extra: object) => admin(`/api/agents/${agent.id}`, { title: agent.title, job: agent.job, purpose: agent.purpose,
        department: agent.department, level: agent.level, may: agent.may, sensitive: agent.sensitive, active: agent.active,
        manager: agent.manager, ...extra });
      expect((await edit({ ai_provider: "local_llm", ai_model: "llama3:70b" })).status).toBe(200);
      agent = (await admin("/api/agents")).body.find((a: any) => a.title === "Local Writer");
      expect(agent.ai_model).toBe("llama3:70b");
      // Switching back to Office default clears the pinned model.
      expect((await edit({ ai_provider: "", ai_model: "ignored" })).status).toBe(200);
      agent = (await admin("/api/agents")).body.find((a: any) => a.title === "Local Writer");
      expect(agent.ai_provider).toBe("");
      expect(agent.ai_model).toBe("");

      // A configured provider connection is really used for model calls, with auth and the chosen model.
      const received: any = {};
      const target = http.createServer((req, res) => {
        let raw = "";
        req.on("data", (chunk) => { raw += chunk; });
        req.on("end", () => {
          received.auth = req.headers.authorization;
          received.body = JSON.parse(raw);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { content: "Real provider result" } }],
            usage: { prompt_tokens: 12, completion_tokens: 8 } }));
        });
      });
      await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
      try {
        const port = (target.address() as AddressInfo).port;
        const provider = (await admin("/api/ai-providers")).body.find((p: any) => p.key === "local_llm");
        expect((await admin(`/api/ai-providers/${provider.id}`, { label: "Local LLM", endpoint: `http://127.0.0.1:${port}/v1`,
          apiKey: "", model: "llama3", fallbackModel: "mistral", autoRoute: true, failover: true, isLocal: true, active: true })).status).toBe(200);
        expect((await edit({ ai_provider: "local_llm", ai_model: "llama3:70b" })).status).toBe(200);
        const result = await complete(config, "TASK: Write a note", { project: "Test" }, false,
          { db, agent: agent.id, department: agent.department, caseId: null });
        expect(result).toEqual({ text: "Real provider result", model: "llama3:70b" });
        expect(received.auth).toBe("Bearer secret");
        expect(received.body.model).toBe("llama3:70b");
      } finally {
        await new Promise<void>((resolve) => target.close(() => resolve()));
      }
    });

    it("collects reusable skill collections and protects built-in ones", async () => {
      const admin = await client("admin@x.test"), staff = await client("staff@x.test");
      expect((await staff("/api/skill-collections")).status).toBe(403);
      expect((await staff("/api/skill-collections", { label: "Nope", skills: ["draft_email"] })).status).toBe(403);

      const seeded = (await admin("/api/skill-collections")).body;
      const builtin = seeded.find((c: any) => c.key === "social_media");
      expect(builtin.builtin).toBe(true);
      expect(builtin.skills).toContain("send_telegram");
      expect(builtin.skills).toContain("send_social");

      expect((await admin("/api/skill-collections", { label: "Launch desk", description: "For launches",
        skills: ["draft_document", "send_telegram", "send_telegram"] })).status).toBe(201);
      const list = (await admin("/api/skill-collections")).body;
      const custom = list.find((c: any) => c.label === "Launch desk");
      expect(custom.key).toBe("launch-desk");
      expect(custom.skills).toEqual(["draft_document", "send_telegram"]);
      expect(custom.builtin).toBe(false);

      // The same label twice gets its own key, so collections never collide.
      expect((await admin("/api/skill-collections", { label: "Launch desk", skills: ["draft_email"] })).status).toBe(201);
      const keys = (await admin("/api/skill-collections")).body.filter((c: any) => c.label === "Launch desk").map((c: any) => c.key).sort();
      expect(keys).toEqual(["launch-desk", "launch-desk-2"]);

      expect((await admin("/api/skill-collections", { label: "Bad skills", skills: ["fly_to_moon"] })).status).toBe(400);
      expect((await admin("/api/skill-collections", { label: "Empty skills", skills: [] })).status).toBe(400);

      expect((await admin(`/api/skill-collections/${custom.id}`, { label: "Launch desk 2", description: "Updated",
        skills: ["draft_document", "post_threads"] })).status).toBe(200);
      const updated = (await admin("/api/skill-collections")).body.find((c: any) => c.id === custom.id);
      expect(updated.label).toBe("Launch desk 2");
      expect(updated.skills).toEqual(["draft_document", "post_threads"]);

      expect((await admin(`/api/skill-collections/${builtin.id}`, { label: "Changed", skills: ["delete"] })).status).toBe(409);
      expect((await admin(`/api/skill-collections/${builtin.id}/delete`, {})).status).toBe(409);
      expect((await admin(`/api/skill-collections/${custom.id}/delete`, {})).status).toBe(200);
      expect((await admin(`/api/skill-collections/${custom.id}/delete`, {})).status).toBe(404);
    });
  });

  describe("extension modules", () => {
    it("adds, tests, updates, toggles and removes a module without code changes", async () => {
      const admin = await client("admin@x.test"), staff = await client("staff@x.test");
      expect((await staff("/api/extensions")).status).toBe(403);
      expect((await staff("/api/extensions", { key: "x", label: "X" })).status).toBe(403);

      const created = await admin("/api/extensions", {
        key: "crm_bridge", label: "CRM Bridge", category: "CRM", description: "Sync deals",
        endpoint: "", token: "tok-123", secret: "sec-456",
        events: ["Case.Done", "task.done", "case.done"], config: { region: "my" }, active: true,
      });
      expect(created.status).toBe(201);
      expect((await admin("/api/extensions", { key: "crm_bridge", label: "Duplicate" })).status).toBe(409);
      expect((await admin("/api/extensions", { key: "bad_config", label: "Bad", config: "{oops" })).status).toBe(400);
      expect((await admin("/api/extensions", { key: "bad_config", label: "Bad", config: "[1,2]" })).status).toBe(400);

      const list = (await admin("/api/extensions")).body;
      const ext = list.find((e: any) => e.key === "crm_bridge");
      expect(ext.category).toBe("crm");
      expect(ext.events).toEqual(["case.done", "task.done"]);
      expect(ext.config).toEqual({ region: "my" });
      expect(ext.tokenSet).toBe(true);
      expect(ext.secretSet).toBe(true);
      expect(ext.token).toBeUndefined();       // secrets never leave the server
      expect(ext.secret).toBeUndefined();

      // Editing with blank secrets keeps the saved ones; blank endpoint reports a useful test error.
      const updated = await admin(`/api/extensions/${ext.id}`, {
        label: "CRM Bridge 2", category: "crm", description: "", endpoint: "", token: "", secret: "",
        events: "case.done, *", config: "{}", active: false,
      });
      expect(updated.status).toBe(200);
      let current = (await admin("/api/extensions")).body.find((e: any) => e.id === ext.id);
      expect(current.label).toBe("CRM Bridge 2");
      expect(current.tokenSet).toBe(true);
      expect(current.events).toEqual(["case.done", "*"]);
      expect(current.active).toBe(false);
      expect((await admin(`/api/extensions/${ext.id}/test`, {})).body.ok).toBe(false);

      expect((await admin(`/api/extensions/${ext.id}/toggle`, {})).body).toEqual({ ok: true, active: true });

      // Point it at a local endpoint and make sure the test call sends the headers and payload.
      const received: any = {};
      const target = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => { body += chunk; });
        req.on("end", () => {
          received.auth = req.headers.authorization;
          received.secret = req.headers["x-office-secret"];
          received.extension = req.headers["x-office-extension"];
          received.body = JSON.parse(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        });
      });
      await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
      try {
        const port = (target.address() as AddressInfo).port;
        expect((await admin(`/api/extensions/${ext.id}`, {
          label: "CRM Bridge 2", category: "crm", description: "Sync deals",
          endpoint: `http://127.0.0.1:${port}/hook`, token: "", secret: "",
          events: "case.done, *", config: { region: "my" }, active: true,
        })).status).toBe(200);
        const tested = await admin(`/api/extensions/${ext.id}/test`, {});
        expect(tested.body.ok).toBe(true);
        expect(received.auth).toBe("Bearer tok-123");
        expect(received.secret).toBe("sec-456");
        expect(received.extension).toBe("crm_bridge");
        expect(received.body).toMatchObject({ test: true, extension: "crm_bridge", event: "ping", config: { region: "my" } });
      } finally {
        target.close();
      }

      expect((await admin(`/api/extensions/${ext.id}/delete`, {})).status).toBe(200);
      expect((await admin(`/api/extensions/${ext.id}/delete`, {})).status).toBe(404);
    });
  });

  describe("Discord extension QR flow", () => {
    it("pairs a bot via QR, links the first text channel and sends messages", async () => {
      const admin = await client("admin@x.test");
      let guilds: { id: string; name: string }[] = [];
      let lastMessage: { auth: string; body: any } | null = null;
      const api = http.createServer((req, res) => {
        let raw = "";
        req.on("data", (chunk) => { raw += chunk; });
        req.on("end", () => {
          const send = (status: number, body: unknown) => {
            res.writeHead(status, { "content-type": "application/json" });
            res.end(JSON.stringify(body));
          };
          if (req.method === "GET" && req.url === "/users/@me") {
            return send(200, { id: "123456789012345678", username: "office_bot" });
          }
          if (req.method === "GET" && req.url === "/users/@me/guilds") return send(200, guilds);
          if (req.method === "GET" && req.url === "/guilds/987654321012345678/channels") {
            return send(200, [
              { id: "555555555555555555", name: "general", type: 0, position: 1 },
              { id: "777777777777777777", name: "announcements", type: 5, position: 0 },
              { id: "888888888888888888", name: "voice", type: 2, position: 0 },
            ]);
          }
          if (req.method === "POST" && req.url === "/channels/555555555555555555/messages") {
            lastMessage = { auth: String(req.headers.authorization ?? ""), body: JSON.parse(raw || "{}") };
            return send(200, { id: "discord-message-1" });
          }
          send(404, { message: "not found" });
        });
      });
      await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
      const apiBase = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
      let extId = 0;
      try {
        const created = await admin("/api/extensions", {
          key: "discord", label: "Discord", category: "messaging", endpoint: "",
          events: ["case.done", "task.done"], config: { apiBase }, active: true,
        });
        expect(created.status).toBe(201);
        extId = created.body.id;

        const started = await admin("/api/discord-ext/connect", { token: "test-discord-token" });
        expect(started.status).toBe(200);
        expect(started.body.status).toBe("qr_ready");
        expect(started.body.botUsername).toBe("office_bot");
        expect(started.body.link).toContain("https://discord.com/oauth2/authorize?client_id=123456789012345678");
        expect(started.body.qr).toMatch(/^data:image\/png;base64,/);

        // Simulate the person authorizing the bot into a server from the QR.
        guilds = [{ id: "987654321012345678", name: "Office Server" }];
        const deadline = Date.now() + 8000;
        let status: any = null;
        while (Date.now() < deadline) {
          status = (await admin("/api/discord-ext/status")).body;
          if (status.status === "connected") break;
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        expect(status.status).toBe("connected");
        expect(status.guildName).toBe("Office Server");
        expect(status.channelId).toBe("555555555555555555");
        expect(status.channelName).toBe("general");
        expect(status.channels.map((c: any) => c.id)).toEqual(["777777777777777777", "555555555555555555"]);

        const [row] = await rows<{ config: string }>(db, "SELECT config FROM extensions WHERE id=?", [extId]);
        expect(JSON.parse(row!.config).defaultChannelId).toBe("555555555555555555");

        const sent = await admin("/api/discord-ext/send", { message: "Hello from AI Office" });
        expect(sent.status).toBe(200);
        expect(sent.body).toMatchObject({ ok: true, messageId: "discord-message-1", channelId: "555555555555555555" });
        expect(lastMessage!.auth).toBe("Bot test-discord-token");
        expect(lastMessage!.body.content).toBe("Hello from AI Office");

        const disconnected = await admin("/api/discord-ext/disconnect", {});
        expect(disconnected.status).toBe(200);
        expect(disconnected.body.status).toBe("disconnected");

        // Remove the test row directly so the real data/extensions/discord package is not touched.
        await exec(db, "DELETE FROM extensions WHERE id=?", [extId]);
        extId = 0;
      } finally {
        if (extId) await exec(db, "DELETE FROM extensions WHERE id=?", [extId]).catch(() => {});
        await new Promise<void>((resolve) => api.close(() => resolve()));
      }
    }, 15000);
  });

  it("shows a department overview only to people who may see that department", async () => {
    const admin = await client("admin@x.test"), staff = await client("staff@x.test"), ops = await client("ops@x.test");
    const level = (await admin("/api/org")).body[0].code;
    const all = await admin(`/api/overview?level=${level}`);
    expect(all.status).toBe(200);
    expect(all.body.agents.length).toBeGreaterThan(0);
    expect(all.body.server.cores).toBeGreaterThan(0);
    expect(all.body.scope.name).toBe("All departments");
    const finance = await admin(`/api/overview?level=${level}&department=finance`);
    expect(finance.body.agents.every((a: any) => a.department === "finance")).toBe(true);
    expect((await ops(`/api/overview?level=${level}&department=finance`)).status).toBe(404); // admin-department approver
    expect((await ops(`/api/overview?level=${level}&department=admin`)).status).toBe(200);
    expect((await staff(`/api/overview?level=${level}&department=admin`)).status).toBe(404);
  });
});

describe("access fixes", () => {
  const userId = async (admin: any, email: string) => (await admin("/api/users")).body.find((u: any) => u.email === email).id;

  it("keeps messaging connections and sending to admins", async () => {
    for (const who of ["staff@x.test", "ops@x.test"]) {
      const user = await client(who);
      for (const name of ["whatsapp", "telegram", "discord", "threads", "x", "linkedin"]) {
        expect((await user(`/api/${name}-ext/status`)).status).toBe(403);
        expect((await user(`/api/${name}-ext/disconnect`, {})).status).toBe(403);
        expect((await user(`/api/${name}-ext/send`, { message: "hi" })).status).toBe(403);
      }
      expect((await user("/api/web-ext/providers")).status).toBe(403);
      expect((await user("/api/Telegram-Ext/disconnect", {})).status).toBe(403);
    }
    const admin = await client("admin@x.test");
    expect((await admin("/api/telegram-ext/status")).status).toBe(200);
  });

  it("lets an OAuth provider return without a cookie, but only with a live state", async () => {
    for (const name of ["x", "threads", "linkedin"]) {
      expect((await fetch(`${base}/api/${name}-ext/callback?code=abc&state=`)).status).toBe(400);
      expect((await fetch(`${base}/api/${name}-ext/callback?code=abc&state=guess`)).status).toBe(400);
      expect((await fetch(`${base}/api/${name}-ext/status`)).status).toBe(401);
    }
  });

  it("ends sessions on password reset and protects history and the admin's own account", async () => {
    const admin = await client("admin@x.test");
    expect((await admin("/api/users", { email: "temp@x.test", password: "short", role: "staff", department: "sales" })).status).toBe(400);
    expect((await admin("/api/users", { email: "temp@x.test", password: PASSWORD, role: "staff", department: "sales" })).status).toBe(201);
    const temp = await client("temp@x.test");
    expect((await temp("/api/me")).status).toBe(200);
    const id = await userId(admin, "temp@x.test");
    const change = (extra: object) => admin(`/api/users/${id}`, { role: "staff", department: "sales", active: true, ...extra });
    expect((await change({ password: "another-long-password" })).status).toBe(200);
    expect((await temp("/api/me")).status).toBe(401);

    const staff = await client("staff@x.test");
    expect((await staff("/api/cases", invoice("HIST-1"))).status).toBe(201);
    expect((await admin(`/api/users/${await userId(admin, "staff@x.test")}/delete`, {})).status).toBe(409);
    expect((await admin(`/api/users/${id}/delete`, {})).status).toBe(200);
    const self = await userId(admin, "admin@x.test");
    expect((await admin(`/api/users/${self}`, { role: "admin", department: "*", active: false })).status).toBe(400);
  });
});

describe("secrets at rest", () => {
  const stored = async (sql: string) => (await rows<{ v: string }>(db, sql))[0]!.v;

  it("encrypts old and new secrets, and still reads them", async () => {
    const admin = await client("admin@x.test");
    const channel = { label: "Blog", endpoint: "http://127.0.0.1:9/post", active: true };
    // Saved before a key existed.
    expect((await admin("/api/social-channels", { key: "blog", token: "plain-token-1234", ...channel })).status).toBe(201);
    expect(await stored("SELECT token v FROM social_channels WHERE key='blog'")).toBe("plain-token-1234");
    process.env.OFFICE_SECRET_KEY = "test-only-key-0123456789-abcdefghij";
    try {
      await migrate(db);
      expect(await stored("SELECT token v FROM social_channels WHERE key='blog'")).toMatch(/^enc:v1:/);
      expect((await rows<{ token: string }>(db, "SELECT token FROM social_channels WHERE key='blog'"))[0]!.token).toBe("plain-token-1234");

      expect((await admin("/api/ai-providers", { key: "sealed", label: "Sealed", endpoint: "http://127.0.0.1:9/v1",
        apiKey: "sk-secret-9876", active: false })).status).toBe(201);
      expect(await stored("SELECT api_key v FROM ai_providers WHERE key='sealed'")).toMatch(/^enc:v1:/);
      const shown = (await admin("/api/ai-providers")).body.find((p: any) => p.key === "sealed");
      expect(shown.keyHint).toBe("•••• 9876");

      // Saving with an empty key keeps the old one.
      expect((await admin(`/api/ai-providers/${shown.id}`, { label: "Sealed 2", endpoint: "http://127.0.0.1:9/v1", apiKey: "", active: false })).status).toBe(200);
      expect((await rows<{ api_key: string }>(db, "SELECT api_key FROM ai_providers WHERE key='sealed'"))[0]!.api_key).toBe("sk-secret-9876");

      process.env.OFFICE_SECRET_KEY = "a-different-key-0123456789-abcdefghij";
      await expect(rows(db, "SELECT api_key FROM ai_providers WHERE key='sealed'")).rejects.toThrow("cannot decrypt");
    } finally {
      await db.run("DELETE FROM ai_providers WHERE key='sealed'");
      await db.run("DELETE FROM social_channels WHERE key='blog'");
      delete process.env.OFFICE_SECRET_KEY;
    }
  });
});
