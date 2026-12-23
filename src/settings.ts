/**
 * Settings and AI usage: which integrations are configured, editable social channels,
 * per-model token prices, and the token/cost history of every model call.
 */
import express, { type Response } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import { audit, exec, rows, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";
import { oauthProviders } from "./sso.js";
import { hashPassword } from "./auth.js";
import { seal } from "./secrets.js";

interface ChannelRow {
  id: number; key: string; label: string; endpoint: string; token: string; active: number; created_at: string;
}

const origin = (config: Config) => config.APP_ORIGIN.replace(/\/+$/, "");
const hostOf = (url?: string) => {
  if (!url) return null;
  try { return new URL(url).host; } catch { return null; }
};
const tokenHint = (token: string) => (token ? `•••• ${token.slice(-4)}` : "");
const number = (value: unknown) => Number(value ?? 0);
const channelKey = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "use lower-case letters, numbers, - or _");
const channel = z.object({
  key: channelKey,
  label: z.string().trim().min(1).max(80),
  endpoint: z.union([z.url(), z.literal("")]).default(""),
  token: z.string().max(4000).default(""),
  active: z.boolean().default(true),
});
const price = z.object({
  model: z.string().trim().min(1).max(120),
  input: z.coerce.number().min(0).max(1_000_000),
  output: z.coerce.number().min(0).max(1_000_000),
  currency: z.string().trim().min(3).max(3).default("USD"),
});

export function settingsRoutes(db: Db, config: Config) {
  const router = express.Router();
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => { if (me(res).role !== "admin") throw new Problem("admins only", 403); return me(res); };

  // Any signed-in person may see which channels exist, so they can pick one for a task. Secrets stay hidden.
  router.get("/branding", async (_req, res) => {
    const values = await rows<{ name: string; value: string }>(db,
      "SELECT name,value FROM settings WHERE name IN ('office_name','office_icon')");
    const map = new Map(values.map((v) => [v.name, v.value]));
    res.json({ officeName: map.get("office_name") ?? "", officeIcon: map.get("office_icon") ?? "" });
  });

  router.post("/branding", async (req, res) => {
    const user = admin(res);
    const body = z.object({
      officeName: z.string().trim().max(80).default(""),
      officeIcon: z.union([z.url(), z.literal("")]).default(""),
    }).parse(req.body);
    await exec(db, `INSERT INTO settings(name,value) VALUES('office_name',?)
      ON CONFLICT(name) DO UPDATE SET value=excluded.value`, [body.officeName]);
    await exec(db, `INSERT INTO settings(name,value) VALUES('office_icon',?)
      ON CONFLICT(name) DO UPDATE SET value=excluded.value`, [body.officeIcon]);
    await audit(db, null, user.email, "office_branding_changed", body);
    res.json(body);
  });

  router.get("/social-channels", async (_req, res) => {
    res.json(await rows(db, "SELECT id,key,label,active,(token<>'') tokenSet FROM social_channels ORDER BY label, key"));
  });

  router.get("/users", async (_req, res) => {
    admin(res);
    res.json(await rows<{ id: number; email: string; role: string; department: string; floor: string; active: number }>(
      db, "SELECT id,email,role,department,floor,active FROM users ORDER BY email"
    ));
  });

  router.post("/users", async (req, res) => {
    const user = admin(res);
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(8, "at least 8 characters").max(200),
      role: z.enum(["admin", "approver", "staff"]),
      department: z.string().min(1),
      floor: z.string().default("*"),
      active: z.boolean().default(true),
    });
    const body = schema.parse(req.body);
    const exists = await rows(db, "SELECT 1 FROM users WHERE lower(email)=lower(?)", [body.email]);
    if (exists.length) throw new Problem("user with that email already exists", 409);
    const hashed = await hashPassword(body.password);
    const { insertId } = await exec(db,
      "INSERT INTO users(email,password_hash,role,department,floor,active) VALUES(?,?,?,?,?,?)",
      [body.email, hashed, body.role, body.department, body.floor, body.active ? 1 : 0]);
    await audit(db, null, user.email, "user_added", { email: body.email, role: body.role, department: body.department });
    res.status(201).json({ id: insertId });
  });

  router.post("/users/:id", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const schema = z.object({
      role: z.enum(["admin", "approver", "staff"]),
      department: z.string().min(1),
      floor: z.string().default("*"),
      active: z.boolean(),
      password: z.union([z.string().min(8).max(200), z.literal("")]).optional(),
    });
    const body = schema.parse(req.body);
    const [target] = await rows<{ email: string }>(db, "SELECT email FROM users WHERE id=?", [id]);
    if (!target) throw new Problem("user not found", 404);
    if (id === user.id && (!body.active || body.role !== "admin"))
      throw new Problem("you cannot deactivate or demote your own admin account");
    if (body.password) {
      const hashed = await hashPassword(body.password);
      await exec(db, "UPDATE users SET role=?, department=?, floor=?, active=?, password_hash=? WHERE id=?",
        [body.role, body.department, body.floor, body.active ? 1 : 0, hashed, id]);
    } else {
      await exec(db, "UPDATE users SET role=?, department=?, floor=?, active=? WHERE id=?",
        [body.role, body.department, body.floor, body.active ? 1 : 0, id]);
    }
    // A new password or a deactivation ends every signed-in session of that user.
    if (body.password || !body.active) await exec(db, "DELETE FROM sessions WHERE user_id=?", [id]);
    await audit(db, null, user.email, "user_changed", { id, role: body.role, department: body.department, active: body.active });
    res.json({ ok: true });
  });

  router.post("/users/:id/delete", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [target] = await rows<{ email: string }>(db, "SELECT email FROM users WHERE id=?", [id]);
    if (!target) throw new Problem("user not found", 404);
    if (target.email === user.email) throw new Problem("you cannot delete your own admin account", 400);
    if ((await rows(db, "SELECT 1 FROM cases WHERE created_by=? LIMIT 1", [id])).length)
      throw new Problem("this user has case history: deactivate the account instead", 409);
    await exec(db, "DELETE FROM users WHERE id=?", [id]);
    await audit(db, null, user.email, "user_deleted", { id, email: target.email });
    res.json({ ok: true });
  });

  router.get("/settings", async (_req, res) => {
    admin(res);
    const [channels, prices, usage, messagingExts, users] = await Promise.all([
      rows<ChannelRow>(db, "SELECT * FROM social_channels ORDER BY label, key"),
      rows<{ model: string; input_per_million: number; output_per_million: number; currency: string; updated_at: string }>(db,
        "SELECT model,input_per_million,output_per_million,currency,updated_at FROM model_prices ORDER BY model"),
      rows<{ first_at: string | null; last_at: string | null; calls: number }>(db,
        "SELECT MIN(at) first_at, MAX(at) last_at, COUNT(*) calls FROM ai_usage"),
      rows<{ key: string; token: string; config: string; active: number }>(db,
        "SELECT key,token,config,active FROM extensions WHERE key IN ('telegram','discord')"),
      rows<{ id: number; email: string; role: string; department: string; floor: string; active: number }>(db,
        "SELECT id,email,role,department,floor,active FROM users ORDER BY email"),
    ]);
    const telegram = messagingExts.find((e) => e.key === "telegram");
    const discord = messagingExts.find((e) => e.key === "discord");
    let telegramTokenSet = Boolean(config.TELEGRAM_BOT_TOKEN);
    if (!telegramTokenSet && telegram?.active) {
      if (telegram.token) telegramTokenSet = true;
      else {
        try {
          const cfg = JSON.parse(telegram.config || "{}") as Record<string, unknown>;
          if (typeof cfg.botToken === "string" && cfg.botToken) telegramTokenSet = true;
        } catch { /* ignore invalid config */ }
      }
    }
    let discordTokenSet = Boolean(config.DISCORD_BOT_TOKEN);
    if (!discordTokenSet && discord?.active) {
      if (discord.token) discordTokenSet = true;
      else {
        try {
          const cfg = JSON.parse(discord.config || "{}") as Record<string, unknown>;
          if (typeof cfg.botToken === "string" && cfg.botToken) discordTokenSet = true;
        } catch { /* ignore invalid config */ }
      }
    }
    const providers = oauthProviders(config);
    res.json({
      app: { environment: config.NODE_ENV, origin: origin(config), database: "SQLite" },
      ai: {
        mode: config.MODEL_MODE,
        currency: "USD",
        cloud: { configured: Boolean(config.CLOUD_URL && config.CLOUD_MODEL), host: hostOf(config.CLOUD_URL),
          model: config.CLOUD_MODEL ?? null, keySet: Boolean(config.CLOUD_KEY) },
        local: { configured: Boolean(config.LOCAL_URL && config.LOCAL_MODEL), host: hostOf(config.LOCAL_URL),
          model: config.LOCAL_MODEL ?? null, keySet: Boolean(config.LOCAL_KEY), allowedHosts: config.LOCAL_ALLOWED_HOSTS },
        usage: { firstAt: usage[0]?.first_at ?? null, lastAt: usage[0]?.last_at ?? null, calls: number(usage[0]?.calls) },
      },
      prices: prices.map((p) => ({ model: p.model, input: number(p.input_per_million),
        output: number(p.output_per_million), currency: p.currency, updatedAt: p.updated_at })),
      channels: channels.map((c) => ({ id: c.id, key: c.key, label: c.label, endpoint: c.endpoint,
        tokenHint: tokenHint(c.token), tokenSet: Boolean(c.token), active: Boolean(c.active), createdAt: c.created_at })),
      users: users.map((u) => ({ id: u.id, email: u.email, role: u.role, department: u.department, floor: u.floor, active: Boolean(u.active) })),
      integrations: {
        whatsapp: { configured: Boolean(config.WHATSAPP_TOKEN && config.WHATSAPP_PHONE_NUMBER_ID),
          verifyTokenSet: Boolean(config.WHATSAPP_VERIFY_TOKEN), appSecretSet: Boolean(config.WHATSAPP_APP_SECRET),
          phoneNumberId: config.WHATSAPP_PHONE_NUMBER_ID ?? null, floor: config.WHATSAPP_FLOOR },
        telegram: { configured: telegramTokenSet, botTokenSet: telegramTokenSet },
        discord: { configured: discordTokenSet, botTokenSet: discordTokenSet },
        threads: { configured: Boolean(config.THREADS_ACCESS_TOKEN && config.THREADS_USER_ID),
          accessTokenSet: Boolean(config.THREADS_ACCESS_TOKEN), userId: config.THREADS_USER_ID ?? null },
        mail: { provider: config.MAIL_PROVIDER, gmailReady: Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET && config.GOOGLE_REFRESH_TOKEN),
          outlookReady: Boolean(config.MS_CLIENT_ID && config.MS_CLIENT_SECRET && config.MS_REFRESH_TOKEN) },
        webhook: { configured: Boolean(config.WEBHOOK_URL), host: hostOf(config.WEBHOOK_URL), secretSet: Boolean(config.WEBHOOK_SECRET) },
      },
      signIn: {
        oauth: providers.map(({ id, label, kind }) => ({ id, label, kind })),
        autoCreate: config.SSO_AUTO_CREATE === "yes",
        allowedDomains: config.OAUTH_ALLOWED_DOMAINS.split(",").map((d) => d.trim()).filter(Boolean),
        callbacks: providers.map(({ id }) => `${origin(config)}/api/auth/oauth/${id}/callback`),
      },
    });
  });

  // ---- Social channels: any platform with a POST endpoint, no code change needed ----
  router.post("/social-channels", async (req, res) => {
    const user = admin(res);
    const body = channel.parse(req.body);
    const exists = await rows(db, "SELECT 1 FROM social_channels WHERE key=?", [body.key]);
    if (exists.length) throw new Problem("a channel with that key already exists", 409);
    const { insertId } = await exec(db,
      "INSERT INTO social_channels(key,label,endpoint,token,active) VALUES(?,?,?,?,?)",
      [body.key, body.label, body.endpoint, seal(body.token), body.active ? 1 : 0]);
    await audit(db, null, user.email, "social_channel_added", { key: body.key, label: body.label, endpoint: body.endpoint });
    res.status(201).json({ id: insertId });
  });

  router.post("/social-channels/:id", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = channel.omit({ key: true }).parse(req.body);
    const done = await exec(db, `UPDATE social_channels SET label=?, endpoint=?,
        token=CASE WHEN ?='' THEN token ELSE ? END, active=? WHERE id=?`,
      [body.label, body.endpoint, body.token, seal(body.token), body.active ? 1 : 0, id]);
    if (!done.affectedRows) throw new Problem("social channel not found", 404);
    await audit(db, null, user.email, "social_channel_changed", { id, label: body.label, endpoint: body.endpoint,
      tokenChanged: Boolean(body.token) });
    res.json({ ok: true });
  });

  router.post("/social-channels/:id/delete", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<{ key: string }>(db, "SELECT key FROM social_channels WHERE id=?", [id]);
    if (!row) throw new Problem("social channel not found", 404);
    await exec(db, "DELETE FROM social_channels WHERE id=?", [id]);
    await audit(db, null, user.email, "social_channel_deleted", { key: row.key });
    res.json({ ok: true });
  });

  /** Send one clearly marked test call. Your endpoint should ignore anything with test=true. */
  router.post("/social-channels/:id/test", async (req, res) => {
    admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [row] = await rows<ChannelRow>(db, "SELECT * FROM social_channels WHERE id=?", [id]);
    if (!row) throw new Problem("social channel not found", 404);
    if (!row.endpoint) return void res.json({ ok: false, error: "Add the channel endpoint first." });
    try {
      const answer = await fetch(row.endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/json", "x-office-channel": row.key,
          ...(row.token ? { authorization: `Bearer ${row.token}` } : {}) },
        body: JSON.stringify({ test: true, channel: row.key,
          text: "AI Office connection test. Your endpoint should ignore test=true." }),
      });
      res.json({ ok: answer.ok, status: answer.status,
        note: answer.ok ? "The endpoint answered." : `The endpoint returned ${answer.status}.` });
    } catch (error) {
      res.json({ ok: false, error: error instanceof Error ? error.message : "the endpoint could not be reached" });
    }
  });

  // ---- Token usage and cost ----
  router.get("/ai-usage", async (req, res) => {
    admin(res);
    const days = z.coerce.number().int().min(1).max(365).default(30).parse(req.query.days ?? 30);
    const since = `-${days - 1} days`;
    const [totals] = await rows<{ calls: number; input: number; output: number; total: number; cost: number }>(db,
      `SELECT COUNT(*) calls, COALESCE(SUM(input_tokens),0) input, COALESCE(SUM(output_tokens),0) output,
         COALESCE(SUM(total_tokens),0) total, COALESCE(SUM(cost),0) cost
       FROM ai_usage WHERE at >= datetime('now', ?)`, [since]);
    const [byDay, byModel, byProvider, byAgent, recent, range] = await Promise.all([
      rows<{ day: string; calls: number; input: number; output: number; total: number; cost: number }>(db,
        `SELECT date(at) day, COUNT(*) calls, SUM(input_tokens) input, SUM(output_tokens) output,
           SUM(total_tokens) total, SUM(cost) cost
         FROM ai_usage WHERE at >= datetime('now', ?) GROUP BY date(at) ORDER BY day`, [since]),
      rows<{ model: string; calls: number; input: number; output: number; total: number; cost: number; currency: string }>(db,
        `SELECT model, COUNT(*) calls, SUM(input_tokens) input, SUM(output_tokens) output, SUM(total_tokens) total,
           SUM(cost) cost, MAX(currency) currency
         FROM ai_usage WHERE at >= datetime('now', ?) GROUP BY model ORDER BY total DESC`, [since]),
      rows<{ provider: string; calls: number; input: number; output: number; total: number; cost: number }>(db,
        `SELECT provider, COUNT(*) calls, SUM(input_tokens) input, SUM(output_tokens) output, SUM(total_tokens) total,
           SUM(cost) cost
         FROM ai_usage WHERE at >= datetime('now', ?) GROUP BY provider ORDER BY total DESC`, [since]),
      rows<{ agent: string | null; title: string | null; department: string | null; calls: number; input: number;
        output: number; total: number; cost: number }>(db,
        `SELECT u.agent, g.title, g.department, COUNT(*) calls, SUM(u.input_tokens) input, SUM(u.output_tokens) output,
           SUM(u.total_tokens) total, SUM(u.cost) cost
         FROM ai_usage u LEFT JOIN agents g ON g.id=u.agent
         WHERE u.at >= datetime('now', ?) GROUP BY u.agent, g.title, g.department ORDER BY total DESC`, [since]),
      rows<{ id: number; at: string; provider: string; model: string; agent: string | null; department: string | null;
        case_id: number | null; input_tokens: number; output_tokens: number; total_tokens: number; cost: number; currency: string }>(db,
        `SELECT id,at,provider,model,agent,department,case_id,input_tokens,output_tokens,total_tokens,cost,currency
         FROM ai_usage WHERE at >= datetime('now', ?) ORDER BY id DESC LIMIT 100`, [since]),
      rows<{ first_at: string | null; last_at: string | null; calls: number }>(db,
        "SELECT MIN(at) first_at, MAX(at) last_at, COUNT(*) calls FROM ai_usage"),
    ]);
    const map = new Map(byDay.map((d) => [d.day, d]));
    const now = new Date();
    const daily: (typeof byDay)[number][] = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10);
      const found = map.get(date);
      daily.push(found ?? { day: date, calls: 0, input: 0, output: 0, total: 0, cost: 0 });
    }
    res.json({
      days,
      firstAt: range[0]?.first_at ?? null,
      lastAt: range[0]?.last_at ?? null,
      allCalls: number(range[0]?.calls),
      totals: { calls: number(totals?.calls), input: number(totals?.input), output: number(totals?.output),
        total: number(totals?.total), cost: number(totals?.cost) },
      byDay: daily.map((d) => ({ ...d, calls: number(d.calls), input: number(d.input), output: number(d.output),
        total: number(d.total), cost: number(d.cost) })),
      byModel: byModel.map((m) => ({ ...m, calls: number(m.calls), input: number(m.input), output: number(m.output),
        total: number(m.total), cost: number(m.cost) })),
      byProvider: byProvider.map((p) => ({ ...p, calls: number(p.calls), input: number(p.input), output: number(p.output),
        total: number(p.total), cost: number(p.cost) })),
      byAgent: byAgent.map((a) => ({ ...a, calls: number(a.calls), input: number(a.input), output: number(a.output),
        total: number(a.total), cost: number(a.cost) })),
      recent: recent.map((r) => ({ ...r, input: number(r.input_tokens), output: number(r.output_tokens),
        total: number(r.total_tokens), cost: number(r.cost) })),
    });
  });

  router.post("/model-prices", async (req, res) => {
    const user = admin(res);
    const body = price.parse(req.body);
    await exec(db, `INSERT INTO model_prices(model,input_per_million,output_per_million,currency,updated_at)
      VALUES(?,?,?,?,datetime('now'))
      ON CONFLICT(model) DO UPDATE SET input_per_million=excluded.input_per_million,
        output_per_million=excluded.output_per_million, currency=excluded.currency, updated_at=datetime('now')`,
      [body.model, body.input, body.output, body.currency.toUpperCase()]);
    await audit(db, null, user.email, "model_price_set", body);
    res.json({ ok: true });
  });

  return router;
}
