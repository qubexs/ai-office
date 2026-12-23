/**
 * Extension modules: webhook/API integrations added from Settings without code changes.
 * Every module can have a bearer token, signing secret, subscribed events and free-form JSON config.
 */
import express, { type Response } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import { audit, exec, rows, type Conn, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";
import { seal } from "./secrets.js";
import multer from "multer";
import AdmZip from "adm-zip";
import fs from "node:fs/promises";
import path from "node:path";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

interface ExtensionRow {
  id: number; key: string; label: string; category: string; description: string;
  endpoint: string; token: string; secret: string; events: string; config: string;
  active: number; created_at: string; updated_at: string;
}

const keyRule = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "use lower-case letters, numbers, - or _");
const moduleSchema = z.object({
  key: keyRule,
  label: z.string().trim().min(1).max(80),
  category: z.string().trim().toLowerCase().min(1).max(40).default("custom"),
  description: z.string().trim().max(300).default(""),
  endpoint: z.union([z.url(), z.literal("")]).default(""),
  token: z.string().max(4000).default(""),
  secret: z.string().max(4000).default(""),
  events: z.union([z.string(), z.array(z.string())]).optional(),
  config: z.unknown().optional(),
  active: z.boolean().default(true),
});

const tokenHint = (value: string) => (value ? `•••• ${value.slice(-4)}` : "");

/** Accepts "case.done, task.done" or ["case.done","task.done"], keeps unique lowercase names. */
function parseEvents(value: string | string[] | undefined): string[] {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[\s,]+/);
  return [...new Set(list.map((e) => e.trim().toLowerCase()).filter(Boolean))].slice(0, 50);
}

/** Extra settings are stored as a JSON object, so new modules can carry any fields they need. */
function parseConfig(value: unknown): string {
  if (value === undefined || value === null) return "{}";
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return "{}";
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Problem("config must be a JSON object", 400);
      return JSON.stringify(parsed);
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem("config must be valid JSON", 400);
    }
  }
  if (typeof value === "object" && !Array.isArray(value)) return JSON.stringify(value);
  throw new Problem("config must be a JSON object", 400);
}

function readConfig(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const show = (row: ExtensionRow) => ({
  id: row.id, key: row.key, label: row.label, category: row.category, description: row.description,
  endpoint: row.endpoint, tokenSet: Boolean(row.token), tokenHint: tokenHint(row.token),
  secretSet: Boolean(row.secret), secretHint: tokenHint(row.secret),
  events: row.events ? row.events.split(",").filter(Boolean) : [],
  config: readConfig(row.config), active: Boolean(row.active),
  createdAt: row.created_at, updatedAt: row.updated_at,
});

/** Endpoints of switched-on modules subscribed to an event. Other features can call this to notify extensions. */
export async function subscribedExtensions(db: Db, event: string): Promise<{ key: string; endpoint: string; token: string; secret: string }[]> {
  const list = await rows<ExtensionRow>(db, "SELECT * FROM extensions WHERE active=1 AND endpoint<>'' ORDER BY key");
  return list
    .filter((row) => row.events.split(",").some((e) => e === "*" || e === event))
    .map((row) => ({ key: row.key, endpoint: row.endpoint, token: row.token, secret: row.secret }));
}

/** True when an extension is installed and switched on. An unregistered key is treated as active for backwards compatibility. */
export async function extensionActive(db: Conn, key: string): Promise<boolean> {
  const found = await rows<{ active: number }>(db, "SELECT active FROM extensions WHERE key=?", [key]);
  return found.length ? Boolean(found[0].active) : true;
}

export async function seedExtensions(db: Db): Promise<void> {
  if (process.env.NODE_ENV === "test") return;
  const extRoot = path.join(process.cwd(), "data", "extensions");
  try {
    const entries = await fs.readdir(extRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const key = entry.name;
      const dir = path.join(extRoot, key);
      let manifest: any = {};
      try {
        const manifestContent = await fs.readFile(path.join(dir, "manifest.json"), "utf8");
        manifest = JSON.parse(manifestContent);
      } catch {
        try {
          const extContent = await fs.readFile(path.join(dir, "extension.json"), "utf8");
          manifest = JSON.parse(extContent);
        } catch {
          continue;
        }
      }

      const label = String(manifest.label || key).trim();
      const category = String(manifest.category || "custom").trim().toLowerCase();
      const description = String(manifest.description || "").trim();
      const endpoint = String(manifest.endpoint || "").trim();
      const events = parseEvents(manifest.events).join(",");
      const config = parseConfig(manifest.config);
      const active = manifest.active !== false ? 1 : 1;

      await exec(db,
        `INSERT INTO extensions(key,label,category,description,endpoint,token,secret,events,config,active)
         VALUES(?,?,?,?,?,'','',?,?,?)
         ON CONFLICT(key) DO UPDATE SET
           label=COALESCE(NULLIF(excluded.label,''), label),
           category=COALESCE(NULLIF(excluded.category,''), category),
           description=COALESCE(NULLIF(excluded.description,''), description),
           endpoint=CASE WHEN extensions.endpoint='' THEN excluded.endpoint ELSE extensions.endpoint END`,
        [key, label, category, description, endpoint, events, seal(config), active]);
    }
  } catch {
    // extensions folder might not exist
  }
}

export function extensionRoutes(db: Db, _config: Config) {
  const router = express.Router();
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => {
    if (me(res).role !== "admin") throw new Problem("admins only", 403);
    return me(res);
  };

  router.get("/extensions", async (_req, res) => {
    admin(res);
    const list = await rows<ExtensionRow>(db, "SELECT * FROM extensions ORDER BY label, key");
    res.json(list.map(show));
  });

  router.get("/extensions/:id/content", async (req, res) => {
    admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<ExtensionRow>(db, "SELECT * FROM extensions WHERE id=?", [id]);
    if (!row) throw new Problem("extension not found", 404);

    const extDir = path.join(process.cwd(), "data", "extensions", row.key);
    const files: { name: string; size: number; modifiedAt: string }[] = [];
    let readme: { name: string; content: string } | null = null;
    let html: { name: string; content: string } | null = null;
    let manifest: Record<string, unknown> | null = null;
    let meta: Record<string, unknown> | null = null;
    let installed = false;

    try {
      const stat = await fs.stat(extDir);
      if (stat.isDirectory()) {
        installed = true;
        const walk = async (dir: string, prefix = "") => {
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              await walk(full, rel);
            } else if (entry.isFile()) {
              const st = await fs.stat(full);
              files.push({ name: rel, size: st.size, modifiedAt: st.mtime.toISOString() });
            }
          }
        };
        await walk(extDir);
        files.sort((a, b) => a.name.localeCompare(b.name));

        try {
          meta = JSON.parse(await fs.readFile(path.join(extDir, ".office-extension.json"), "utf8"));
        } catch { /* optional metadata */ }

        const manifestFile = files.find((f) => /(^|\/)(manifest|extension)\.json$/i.test(f.name));
        if (manifestFile) {
          try {
            manifest = JSON.parse(await fs.readFile(path.join(extDir, manifestFile.name), "utf8"));
          } catch { /* invalid manifest fallback */ }
        }

        const readmeFile = files.find((f) => /(^|\/)(readme|docs|documentation)(\.(md|markdown|txt|html?))?$/i.test(f.name));
        if (readmeFile) {
          const content = await fs.readFile(path.join(extDir, readmeFile.name), "utf8");
          readme = { name: readmeFile.name, content: content.slice(0, 100_000) };
        }

        const htmlFile = files.find((f) => /(^|\/)(view|index|ui|content)\.html?$/i.test(f.name));
        if (htmlFile) {
          const content = await fs.readFile(path.join(extDir, htmlFile.name), "utf8");
          html = { name: htmlFile.name, content: content.slice(0, 200_000) };
        }
      }
    } catch {
      installed = false;
    }

    const pickText = (...values: unknown[]): string | null => {
      for (const value of values) {
        if (typeof value === "string" && value.trim()) return value;
      }
      return null;
    };

    res.json({
      extension: show(row),
      package: {
        installed,
        files,
        meta,
        manifest,
        readme,
        html,
        content: pickText(manifest?.content, manifest?.html, manifest?.view),
        markdown: pickText(manifest?.markdown, manifest?.documentation, manifest?.readme, manifest?.docs),
      },
    });
  });

  router.post("/extensions", async (req, res) => {
    const user = admin(res);
    const body = moduleSchema.parse(req.body);
    const exists = await rows(db, "SELECT 1 FROM extensions WHERE key=?", [body.key]);
    if (exists.length) throw new Problem("an extension with that key already exists", 409);
    const { insertId } = await exec(db,
      `INSERT INTO extensions(key,label,category,description,endpoint,token,secret,events,config,active)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      [body.key, body.label, body.category, body.description, body.endpoint, seal(body.token), seal(body.secret),
        parseEvents(body.events).join(","), seal(parseConfig(body.config)), body.active ? 1 : 0]);
    await audit(db, null, user.email, "extension_added", { key: body.key, label: body.label, category: body.category });
    res.status(201).json({ id: insertId });
  });

  router.post("/extensions/:id", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = moduleSchema.omit({ key: true }).parse(req.body);
    const done = await exec(db,
      `UPDATE extensions SET label=?, category=?, description=?, endpoint=?,
         token=CASE WHEN ?='' THEN token ELSE ? END,
         secret=CASE WHEN ?='' THEN secret ELSE ? END,
         events=?, config=?, active=?, updated_at=datetime('now') WHERE id=?`,
      [body.label, body.category, body.description, body.endpoint, body.token, seal(body.token),
        body.secret, seal(body.secret), parseEvents(body.events).join(","), seal(parseConfig(body.config)),
        body.active ? 1 : 0, id]);
    if (!done.affectedRows) throw new Problem("extension not found", 404);
    await audit(db, null, user.email, "extension_changed", { id, label: body.label, category: body.category,
      endpoint: body.endpoint, tokenChanged: Boolean(body.token), secretChanged: Boolean(body.secret),
      active: body.active });
    res.json({ ok: true });
  });

  router.post("/extensions/:id/toggle", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ key: string; active: number }>(db, "SELECT key,active FROM extensions WHERE id=?", [id]);
    if (!row) throw new Problem("extension not found", 404);
    const active = row.active ? 0 : 1;
    await exec(db, "UPDATE extensions SET active=?, updated_at=datetime('now') WHERE id=?", [active, id]);
    await audit(db, null, user.email, active ? "extension_enabled" : "extension_disabled", { key: row.key });
    res.json({ ok: true, active: Boolean(active) });
  });

  router.post("/extensions/install-zip", upload.single("file"), async (req, res) => {
    const user = admin(res);
    const file = req.file;
    if (!file) throw new Problem("no zip file uploaded", 400);

    let zip: AdmZip;
    try {
      zip = new AdmZip(file.buffer);
    } catch {
      throw new Problem("invalid zip archive", 400);
    }

    const entries = zip.getEntries();
    let manifestData: any = {};
    const manifestEntry = entries.find((e) => {
      const name = e.entryName.toLowerCase();
      return name.endsWith("manifest.json") || name.endsWith("extension.json");
    });
    if (manifestEntry) {
      try {
        manifestData = JSON.parse(manifestEntry.getData().toString("utf8"));
      } catch {
        throw new Problem("invalid manifest.json in zip archive", 400);
      }
    }

    const fallbackKey = path.basename(file.originalname || "extension", ".zip").toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 40);
    const key = keyRule.parse(manifestData.key || fallbackKey);
    const label = String(manifestData.label || fallbackKey).trim().slice(0, 80);
    const category = String(manifestData.category || "custom").trim().toLowerCase().slice(0, 40);
    const description = String(manifestData.description || "").trim().slice(0, 300);
    const endpoint = String(manifestData.endpoint || "").trim();
    const token = String(manifestData.token || "").trim();
    const secret = String(manifestData.secret || "").trim();
    const events = parseEvents(manifestData.events).join(",");
    const config = parseConfig(manifestData.config);
    const active = manifestData.active !== false ? 1 : 0;

    const extDir = path.join(process.cwd(), "data", "extensions", key);
    await fs.mkdir(extDir, { recursive: true });
    zip.extractAllTo(extDir, true);
    await fs.writeFile(
      path.join(extDir, ".office-extension.json"),
      JSON.stringify({ source: "zip", archiveName: file.originalname, installedAt: new Date().toISOString() }, null, 2),
      "utf8",
    );

    const existing = await rows<{ id: number }>(db, "SELECT id FROM extensions WHERE key=?", [key]);
    if (existing.length) {
      await exec(db,
        `UPDATE extensions SET label=?, category=?, description=?, endpoint=?,
           token=CASE WHEN ?='' THEN token ELSE ? END,
           secret=CASE WHEN ?='' THEN secret ELSE ? END,
           events=?, config=?, active=?, updated_at=datetime('now') WHERE key=?`,
        [label, category, description, endpoint, token, seal(token), secret, seal(secret), events, seal(config), active, key]);
      await audit(db, null, user.email, "extension_updated_zip", { key, label });
      res.json({ ok: true, key, updated: true });
    } else {
      const { insertId } = await exec(db,
        `INSERT INTO extensions(key,label,category,description,endpoint,token,secret,events,config,active)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        [key, label, category, description, endpoint, seal(token), seal(secret), events, seal(config), active]);
      await audit(db, null, user.email, "extension_installed_zip", { key, label });
      res.status(201).json({ id: insertId, key, installed: true });
    }
  });

  router.post("/extensions/:id/uninstall", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ key: string }>(db, "SELECT key FROM extensions WHERE id=?", [id]);
    if (!row) throw new Problem("extension not found", 404);
    await exec(db, "DELETE FROM extensions WHERE id=?", [id]);
    const extDir = path.join(process.cwd(), "data", "extensions", row.key);
    await fs.rm(extDir, { recursive: true, force: true }).catch(() => {});
    await audit(db, null, user.email, "extension_uninstalled", { key: row.key });
    res.json({ ok: true });
  });

  router.post("/extensions/:id/active", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const { active } = z.object({ active: z.boolean() }).parse(req.body);
    const [row] = await rows<{ key: string }>(db, "SELECT key FROM extensions WHERE id=?", [id]);
    if (!row) throw new Problem("extension not found", 404);
    const val = active ? 1 : 0;
    await exec(db, "UPDATE extensions SET active=?, updated_at=datetime('now') WHERE id=?", [val, id]);
    await audit(db, null, user.email, active ? "extension_enabled" : "extension_disabled", { key: row.key });
    res.json({ ok: true, active });
  });

  router.post("/extensions/:id/delete", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ key: string }>(db, "SELECT key FROM extensions WHERE id=?", [id]);
    if (!row) throw new Problem("extension not found", 404);
    await exec(db, "DELETE FROM extensions WHERE id=?", [id]);
    const extDir = path.join(process.cwd(), "data", "extensions", row.key);
    await fs.rm(extDir, { recursive: true, force: true }).catch(() => {});
    await audit(db, null, user.email, "extension_deleted", { key: row.key });
    res.json({ ok: true });
  });

  /** Send one clearly marked test call. The endpoint should ignore requests with test=true. */
  router.post("/extensions/:id/test", async (req, res) => {
    admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<ExtensionRow>(db, "SELECT * FROM extensions WHERE id=?", [id]);
    if (!row) throw new Problem("extension not found", 404);
    if (!row.endpoint) return void res.json({ ok: false, error: "Add the extension endpoint first." });
    try {
      const answer = await fetch(row.endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: {
          "content-type": "application/json",
          "x-office-extension": row.key,
          ...(row.token ? { authorization: `Bearer ${row.token}` } : {}),
          ...(row.secret ? { "x-office-secret": row.secret } : {}),
        },
        body: JSON.stringify({ test: true, extension: row.key, event: "ping",
          at: new Date().toISOString(), config: readConfig(row.config) }),
      });
      res.json({ ok: answer.ok, status: answer.status,
        note: answer.ok ? "The endpoint answered." : `The endpoint returned ${answer.status}.` });
    } catch (error) {
      res.json({ ok: false, error: error instanceof Error ? error.message : "the endpoint could not be reached" });
    }
  });

  return router;
}
