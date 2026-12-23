/**
 * AI Provider connections, auto-fetch models, auto-sync, routing and failover settings.
 */
import express, { type Response } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import { audit, exec, rows, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";
import { seal } from "./secrets.js";

const providerSchema = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "use lower-case letters, numbers, - or _"),
  label: z.string().trim().min(1).max(80),
  endpoint: z.string().trim().max(500),
  apiKey: z.string().max(4000).default(""),
  model: z.string().trim().max(120).default(""),
  fallbackModel: z.string().trim().max(120).default(""),
  autoRoute: z.boolean().default(true),
  failover: z.boolean().default(true),
  isLocal: z.boolean().default(false),
  active: z.boolean().default(true),
});

export function aiProviderRoutes(db: Db, config: Config) {
  const router = express.Router();
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => { if (me(res).role !== "admin") throw new Problem("admins only", 403); return me(res); };

  router.get("/ai-providers", async (_req, res) => {
    admin(res);
    const list = await rows<{
      id: number; key: string; label: string; endpoint: string; api_key: string;
      model: string; fallback_model: string; auto_route: number; failover: number;
      is_local: number; active: number; created_at: string; updated_at: string;
    }>(db, "SELECT * FROM ai_providers ORDER BY label, key");

    res.json(list.map((p) => ({
      id: p.id,
      key: p.key,
      label: p.label,
      endpoint: p.endpoint,
      keySet: Boolean(p.api_key),
      keyHint: p.api_key ? `•••• ${p.api_key.slice(-4)}` : "",
      model: p.model,
      fallbackModel: p.fallback_model,
      autoRoute: Boolean(p.auto_route),
      failover: Boolean(p.failover),
      isLocal: Boolean(p.is_local),
      active: Boolean(p.active),
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    })));
  });

  router.post("/ai-providers", async (req, res) => {
    const user = admin(res);
    const body = providerSchema.parse(req.body);
    const exists = await rows(db, "SELECT 1 FROM ai_providers WHERE key=?", [body.key]);
    if (exists.length) throw new Problem("an AI provider with that key already exists", 409);

    const { insertId } = await exec(db,
      `INSERT INTO ai_providers(key,label,endpoint,api_key,model,fallback_model,auto_route,failover,is_local,active)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      [body.key, body.label, body.endpoint, seal(body.apiKey), body.model, body.fallbackModel,
       body.autoRoute ? 1 : 0, body.failover ? 1 : 0, body.isLocal ? 1 : 0, body.active ? 1 : 0]);
    await audit(db, null, user.email, "ai_provider_added", { key: body.key, label: body.label, endpoint: body.endpoint });
    res.status(201).json({ id: insertId });
  });

  router.post("/ai-providers/:id", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = providerSchema.omit({ key: true }).parse(req.body);

    const done = await exec(db,
      `UPDATE ai_providers SET label=?, endpoint=?,
       api_key=CASE WHEN ?='' THEN api_key ELSE ? END,
       model=?, fallback_model=?, auto_route=?, failover=?, is_local=?, active=?, updated_at=datetime('now')
       WHERE id=?`,
      [body.label, body.endpoint, body.apiKey, seal(body.apiKey), body.model, body.fallbackModel,
       body.autoRoute ? 1 : 0, body.failover ? 1 : 0, body.isLocal ? 1 : 0, body.active ? 1 : 0, id]);
    if (!done.affectedRows) throw new Problem("AI provider not found", 404);
    await audit(db, null, user.email, "ai_provider_changed", { id, label: body.label, keyChanged: Boolean(body.apiKey) });
    res.json({ ok: true });
  });

  router.post("/ai-providers/:id/toggle", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ active: number }>(db, "SELECT active FROM ai_providers WHERE id=?", [id]);
    if (!row) throw new Problem("AI provider not found", 404);
    const next = row.active ? 0 : 1;
    await exec(db, "UPDATE ai_providers SET active=?, updated_at=datetime('now') WHERE id=?", [next, id]);
    await audit(db, null, user.email, "ai_provider_toggled", { id, active: Boolean(next) });
    res.json({ ok: true, active: Boolean(next) });
  });

  router.post("/ai-providers/:id/delete", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ key: string }>(db, "SELECT key FROM ai_providers WHERE id=?", [id]);
    if (!row) throw new Problem("AI provider not found", 404);
    await exec(db, "DELETE FROM ai_providers WHERE id=?", [id]);
    await audit(db, null, user.email, "ai_provider_deleted", { key: row.key });
    res.json({ ok: true });
  });

  /** Auto-fetch available models from the provider endpoint GET /models */
  router.post("/ai-providers/:id/models", async (req, res) => {
    admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ endpoint: string; api_key: string }>(db, "SELECT endpoint, api_key FROM ai_providers WHERE id=?", [id]);
    if (!row) throw new Problem("AI provider not found", 404);
    if (!row.endpoint) return void res.json({ ok: false, error: "Add the endpoint URL first." });

    try {
      const url = `${row.endpoint.replace(/\/$/, "")}/models`;
      const answer = await fetch(url, {
        method: "GET",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", ...(row.api_key ? { authorization: `Bearer ${row.api_key}` } : {}) },
      });
      if (!answer.ok) return void res.json({ ok: false, error: `Provider returned status ${answer.status}` });
      const data = (await answer.json()) as { data?: { id?: string }[]; models?: { id?: string }[] };
      const list = (data.data ?? data.models ?? []).map((m) => m.id).filter(Boolean) as string[];
      res.json({ ok: true, models: list });
    } catch (error) {
      res.json({ ok: false, error: error instanceof Error ? error.message : "could not reach provider models endpoint" });
    }
  });

  /** Test connection and auto-sync provider status */
  router.post("/ai-providers/:id/test", async (req, res) => {
    admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ label: string; endpoint: string; api_key: string; model: string }>(
      db, "SELECT label, endpoint, api_key, model FROM ai_providers WHERE id=?", [id]);
    if (!row) throw new Problem("AI provider not found", 404);
    if (!row.endpoint) return void res.json({ ok: false, error: "Add the provider endpoint first." });

    try {
      const url = `${row.endpoint.replace(/\/$/, "")}/chat/completions`;
      const answer = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", ...(row.api_key ? { authorization: `Bearer ${row.api_key}` } : {}) },
        body: JSON.stringify({
          model: row.model || "gpt-4o-mini",
          messages: [{ role: "user", content: "AI Office connection test." }],
          max_tokens: 10,
        }),
      });
      res.json({ ok: answer.ok, status: answer.status,
        note: answer.ok ? `Successfully connected to ${row.label}.` : `Provider returned status ${answer.status}.` });
    } catch (error) {
      res.json({ ok: false, error: error instanceof Error ? error.message : "could not connect to provider endpoint" });
    }
  });

  return router;
}
