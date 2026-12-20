import express, { type Response } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import { audit, exec, rows, type Conn, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";

export interface AIProvider {
  id: number;
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  freeModels: string[];
  priority: number;
  active: boolean;
  createdAt: string;
}

export interface AgentRoute {
  agent: string;
  providerId: number | null;
  model: string;
  providerName?: string;
}

const providerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  baseUrl: z.string().url(),
  apiKey: z.string().max(4000).default(""),
  priority: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
});

const routeSchema = z.object({
  agent: z.string().trim().min(1).max(64),
  providerId: z.coerce.number().int().positive(),
  model: z.string().trim().min(1).max(120),
});

export async function listProviders(db: Conn): Promise<AIProvider[]> {
  const raw = await rows<{ id: number; name: string; base_url: string; api_key: string; models: string; free_models: string; priority: number; active: number; created_at: string }>(
    db, "SELECT * FROM ai_providers ORDER BY priority ASC, id ASC"
  );
  return raw.map(p => ({
    id: p.id,
    name: p.name,
    baseUrl: p.base_url,
    apiKey: p.api_key,
    models: JSON.parse(p.models || "[]"),
    freeModels: JSON.parse(p.free_models || "[]"),
    priority: p.priority,
    active: Boolean(p.active),
    createdAt: p.created_at,
  }));
}

export async function detectModels(db: Conn, providerId: number): Promise<{ models: string[]; freeModels: string[] }> {
  const [p] = await rows<{ base_url: string; api_key: string }>(db, "SELECT base_url, api_key FROM ai_providers WHERE id=?", [providerId]);
  if (!p) throw new Problem("provider not found", 404);
  const url = `${p.base_url.replace(/\/$/, "")}/models`;
  const res = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(15_000),
    headers: { ...(p.api_key ? { authorization: `Bearer ${p.api_key}` } : {}) },
  });
  if (!res.ok) throw new Error(`Provider returned ${res.status} when fetching models`);
  const data = (await res.json()) as { data?: { id?: string; name?: string }[] } | { models?: { id?: string; name?: string }[] } | string[];
  let list: string[] = [];
  if (Array.isArray(data)) {
    list = data.map(m => typeof m === "string" ? m : (m as any).id || (m as any).name || "").filter(Boolean);
  } else if (data && typeof data === "object") {
    const arr = (data as any).data || (data as any).models || [];
    if (Array.isArray(arr)) {
      list = arr.map(m => typeof m === "string" ? m : m?.id || m?.name || "").filter(Boolean);
    }
  }
  const freeModels = list.filter(m => {
    const lower = m.toLowerCase();
    return lower.includes("free") || lower.includes(":free");
  });
  await exec(db, "UPDATE ai_providers SET models=?, free_models=? WHERE id=?", [JSON.stringify(list), JSON.stringify(freeModels), providerId]);
  return { models: list, freeModels };
}

export function aiManagementRoutes(db: Db, _config: Config) {
  const router = express.Router();
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => { if (me(res).role !== "admin") throw new Problem("admins only", 403); return me(res); };

  router.get("/ai/providers", async (_req, res) => {
    admin(res);
    const providers = await listProviders(db);
    res.json(providers);
  });

  router.post("/ai/providers", async (req, res) => {
    const user = admin(res);
    const body = providerSchema.parse(req.body);
    const { insertId } = await exec(db,
      "INSERT INTO ai_providers(name, base_url, api_key, priority, active) VALUES(?, ?, ?, ?, ?)",
      [body.name, body.baseUrl, body.apiKey, body.priority, body.active ? 1 : 0]
    );
    await audit(db, null, user.email, "ai_provider_added", { name: body.name, baseUrl: body.baseUrl });
    res.status(201).json({ id: insertId });
  });

  router.post("/ai/providers/:id", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = providerSchema.parse(req.body);
    const done = await exec(db,
      "UPDATE ai_providers SET name=?, base_url=?, api_key=CASE WHEN ?='' THEN api_key ELSE ? END, priority=?, active=? WHERE id=?",
      [body.name, body.baseUrl, body.apiKey, body.apiKey, body.priority, body.active ? 1 : 0, id]
    );
    if (!done.affectedRows) throw new Problem("provider not found", 404);
    await audit(db, null, user.email, "ai_provider_changed", { id, name: body.name });
    res.json({ ok: true });
  });

  router.post("/ai/providers/:id/delete", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    await exec(db, "DELETE FROM ai_providers WHERE id=?", [id]);
    await audit(db, null, user.email, "ai_provider_deleted", { id });
    res.json({ ok: true });
  });

  router.post("/ai/providers/:id/detect-models", async (req, res) => {
    admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    try {
      const result = await detectModels(db, id);
      res.json({ ok: true, ...result });
    } catch (e) {
      res.status(502).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.get("/ai/routes", async (_req, res) => {
    admin(res);
    const routes = await rows<AgentRoute>(db,
      `SELECT r.agent, r.provider_id as providerId, r.model, p.name as providerName 
       FROM agent_model_routes r LEFT JOIN ai_providers p ON p.id=r.provider_id`
    );
    res.json(routes);
  });

  router.post("/ai/routes", async (req, res) => {
    const user = admin(res);
    const body = routeSchema.parse(req.body);
    await exec(db,
      "INSERT INTO agent_model_routes(agent, provider_id, model) VALUES(?, ?, ?) ON CONFLICT(agent) DO UPDATE SET provider_id=?, model=?",
      [body.agent, body.providerId, body.model, body.providerId, body.model]
    );
    await audit(db, null, user.email, "ai_route_changed", { agent: body.agent, model: body.model });
    res.json({ ok: true });
  });

  return router;
}
