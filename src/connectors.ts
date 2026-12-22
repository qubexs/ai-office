import { createHmac } from "node:crypto";
import type { Config } from "./config.js";
import { exec, rows, type Conn } from "./db.js";
import { extensionActive } from "./extensions.js";
import type { Kind } from "./office.js";
import type { Payload } from "./rules.js";

export interface Connector { execute(actionId: number, kind: Kind, payload: Payload): Promise<string> }

async function call(url: string, init: RequestInit): Promise<any> {
  const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

async function accessToken(url: string, fields: Record<string, string | undefined>): Promise<string> {
  if (Object.values(fields).some((v) => !v)) throw new Error("mail credentials are incomplete");
  const body = new URLSearchParams(fields as Record<string, string>);
  return (await call(url, { method: "POST", body })).access_token;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });
const header = (value: string) => `=?utf-8?B?${Buffer.from(value).toString("base64")}?=`;

async function gmailDraft(c: Config, p: Payload) {
  const token = await accessToken("https://oauth2.googleapis.com/token", { grant_type: "refresh_token",
    client_id: c.GOOGLE_CLIENT_ID, client_secret: c.GOOGLE_CLIENT_SECRET, refresh_token: c.GOOGLE_REFRESH_TOKEN });
  const mime = [`To: ${p.to}`, `Subject: ${header(p.subject ?? "")}`, "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8", "", p.body].join("\r\n");
  const res = await call("https://gmail.googleapis.com/gmail/v1/users/me/drafts", { method: "POST",
    headers: bearer(token), body: JSON.stringify({ message: { raw: Buffer.from(mime).toString("base64url") } }) });
  return `gmail draft ${res.id}`;
}

async function outlookDraft(c: Config, p: Payload) {
  const token = await accessToken(`https://login.microsoftonline.com/${c.MS_TENANT_ID}/oauth2/v2.0/token`, {
    grant_type: "refresh_token", client_id: c.MS_CLIENT_ID, client_secret: c.MS_CLIENT_SECRET,
    refresh_token: c.MS_REFRESH_TOKEN, scope: "https://graph.microsoft.com/Mail.ReadWrite offline_access" });
  const res = await call("https://graph.microsoft.com/v1.0/me/messages", { method: "POST", headers: bearer(token),
    body: JSON.stringify({ subject: p.subject, body: { contentType: "Text", content: p.body },
      toRecipients: [{ emailAddress: { address: p.to } }] }) });
  return `outlook draft ${res.id}`;
}

/**
 * Email drafts go to Gmail or Outlook. Everything else is POSTed to WEBHOOK_URL (your ERP, CRM, n8n),
 * signed with HMAC and carrying an idempotency key. With no webhook it is only recorded.
 */
/**
 * WhatsApp replies use the Meta Cloud API when configured. Otherwise, if the
 * built-in WhatsApp Web QR session is linked, the message is queued in SQLite
 * for the server process (which owns the linked browser) to send.
 */
async function whatsappSend(c: Config, p: Payload, db: Conn | undefined, actionId: number) {
  if (db && !(await extensionActive(db, "whatsapp"))) {
    throw new Error("WhatsApp extension is inactive in Settings → Integrations");
  }
  const recipient = (p.to ?? "").trim();
  if (c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID) {
    if (recipient.includes("@lid")) {
      throw new Error("WhatsApp Cloud API needs a real phone number, not a privacy ID");
    }
    const to = recipient.replace(/@.*$/, "").replace(/[^\d]/g, "");
    const res = await call(`https://graph.facebook.com/v20.0/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST", headers: { authorization: `Bearer ${c.WHATSAPP_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: p.body ?? "" } }),
    });
    return `whatsapp message ${res.messages?.[0]?.id ?? "sent"}`;
  }
  if (db) {
    const [linked] = await rows<{ value: string }>(db, "SELECT value FROM settings WHERE name='whatsapp_linked'");
    if (linked?.value === "1") {
      // Keep a full JID (phone@c.us or privacy@lid) so the linked phone can reply
      // to the exact chat it received the report from.
      const to = recipient.includes("@") ? recipient : recipient.replace(/[^\d]/g, "");
      await exec(db, `INSERT INTO whatsapp_outbox(action_id,to_phone,body,status,note,updated_at)
        VALUES(?,?,?,'pending',NULL,datetime('now'))
        ON CONFLICT(action_id) DO UPDATE SET to_phone=excluded.to_phone, body=excluded.body,
          status='pending', note=NULL, updated_at=datetime('now')`, [actionId, to, p.body ?? ""]);
      const [queued] = await rows<{ id: number }>(db, "SELECT id FROM whatsapp_outbox WHERE action_id=?", [actionId]);
      const deadline = Date.now() + 8000;
      while (queued && Date.now() < deadline) {
        const [state] = await rows<{ status: string; note: string | null }>(db,
          "SELECT status,note FROM whatsapp_outbox WHERE id=?", [queued.id]);
        if (state?.status === "sent") return state.note || "whatsapp message sent";
        if (state?.status === "failed") throw new Error(state.note || "WhatsApp send failed");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return "queued for WhatsApp Web delivery";
    }
  }
  return "recorded only (WhatsApp not configured)";
}

async function telegramSend(c: Config, p: Payload, db?: Conn) {
  let token = c.TELEGRAM_BOT_TOKEN;
  let defaultChat = "";
  if (db) {
    const [ext] = await rows<{ token: string; config: string; active: number }>(db,
      "SELECT token,config,active FROM extensions WHERE key='telegram'");
    if (ext?.active) {
      if (!token) token = ext.token;
      try {
        const cfg = JSON.parse(ext.config || "{}") as Record<string, unknown>;
        if (!token && typeof cfg.botToken === "string") token = cfg.botToken;
        if (typeof cfg.defaultChatId === "string") defaultChat = cfg.defaultChatId.trim();
      } catch { /* ignore invalid extension config */ }
    }
  }
  if (!token) return "recorded only (Telegram not configured)";
  const chatId = p.to || defaultChat;
  if (!chatId) throw new Error("Telegram recipient is missing");
  const res = await call(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: p.body ?? "", disable_web_page_preview: true }),
  });
  return `telegram message ${res.result?.message_id ?? "sent"}`;
}

async function discordSend(c: Config, p: Payload, db?: Conn) {
  let token = c.DISCORD_BOT_TOKEN;
  let defaultChannel = "";
  let apiBase = "https://discord.com/api/v10";
  if (db) {
    const [ext] = await rows<{ token: string; config: string; active: number }>(db,
      "SELECT token,config,active FROM extensions WHERE key='discord'");
    if (ext?.active) {
      if (!token) token = ext.token;
      try {
        const cfg = JSON.parse(ext.config || "{}") as Record<string, unknown>;
        if (!token && typeof cfg.botToken === "string") token = cfg.botToken;
        if (typeof cfg.apiBase === "string" && cfg.apiBase.trim()) apiBase = cfg.apiBase.trim();
        if (typeof cfg.defaultChannelId === "string" && cfg.defaultChannelId.trim()) {
          defaultChannel = cfg.defaultChannelId.trim();
        } else if (typeof cfg.channelId === "string") {
          defaultChannel = cfg.channelId.trim();
        }
      } catch { /* ignore invalid extension config */ }
    }
  }
  if (!token) return "recorded only (Discord not configured)";
  const channelId = (p.to || defaultChannel).trim();
  if (!channelId) throw new Error("Discord recipient is missing");
  const res = await call(`${apiBase.replace(/\/+$/, "")}/channels/${encodeURIComponent(channelId)}/messages`, {
    method: "POST", headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ content: p.body ?? "", allowed_mentions: { parse: [] } }),
  });
  return `discord message ${res.id ?? "sent"}`;
}

async function threadsPost(c: Config, p: Payload, db?: Conn) {
  let token = c.THREADS_ACCESS_TOKEN;
  let userId = c.THREADS_USER_ID;
  let apiBase = "https://graph.threads.net/v1.0";
  if (db) {
    const [ext] = await rows<{ token: string; config: string; active: number }>(db,
      "SELECT token,config,active FROM extensions WHERE key='threads'");
    if (ext?.active) {
      if (!token) token = ext.token;
      try {
        const cfg = JSON.parse(ext.config || "{}") as Record<string, unknown>;
        if (!token && typeof cfg.accessToken === "string") token = cfg.accessToken;
        if (typeof cfg.userId === "string" && cfg.userId.trim()) userId = cfg.userId.trim();
        if (typeof cfg.apiBase === "string" && cfg.apiBase.trim()) apiBase = cfg.apiBase.trim();
      } catch { /* ignore */ }
    }
  }
  if (!token || !userId) return "recorded only (Threads not configured)";
  const create = await call(`${apiBase.replace(/\/+$/, "")}/${encodeURIComponent(userId)}/threads`, {
    method: "POST",
    body: new URLSearchParams({ media_type: "TEXT", text: p.body ?? "", access_token: token }),
  });
  const published = await call(`${apiBase.replace(/\/+$/, "")}/${encodeURIComponent(userId)}/threads_publish`, {
    method: "POST", body: new URLSearchParams({ creation_id: create.id, access_token: token }),
  });
  return `threads post ${published.id ?? create.id ?? "published"}`;
}

async function xPost(c: Config, p: Payload, db?: Conn) {
  let token = c.X_ACCESS_TOKEN;
  let apiBase = "https://api.x.com/2";
  if (db) {
    const [ext] = await rows<{ token: string; config: string; active: number }>(db,
      "SELECT token,config,active FROM extensions WHERE key='x'");
    if (ext?.active) {
      if (!token) token = ext.token;
      try {
        const cfg = JSON.parse(ext.config || "{}") as Record<string, unknown>;
        if (!token && typeof cfg.accessToken === "string") token = cfg.accessToken;
        if (typeof cfg.apiBase === "string" && cfg.apiBase.trim()) apiBase = cfg.apiBase.trim();
      } catch { /* ignore */ }
    }
  }
  if (!token) return "recorded only (X not configured)";
  const res = await call(`${apiBase.replace(/\/+$/, "")}/tweets`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ text: p.body ?? "" }),
  });
  return `x tweet ${res.data?.id ?? "posted"}`;
}

async function linkedinPost(c: Config, p: Payload, db?: Conn) {
  let token = c.LINKEDIN_ACCESS_TOKEN;
  let userId = c.LINKEDIN_USER_ID;
  if (db) {
    const [ext] = await rows<{ token: string; config: string; active: number }>(db,
      "SELECT token,config,active FROM extensions WHERE key='linkedin'");
    if (ext?.active) {
      if (!token) token = ext.token;
      try {
        const cfg = JSON.parse(ext.config || "{}") as Record<string, unknown>;
        if (!token && typeof cfg.accessToken === "string") token = cfg.accessToken;
        if (typeof cfg.userId === "string" && cfg.userId.trim()) userId = cfg.userId.trim();
      } catch { /* ignore */ }
    }
  }
  if (!token) return "recorded only (LinkedIn not configured)";
  const authorUrn = `urn:li:person:${userId || "me"}`;
  const res = await call("https://api.linkedin.com/v2/ugcPosts", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "X-Restli-Protocol-Version": "2.0.0" },
    body: JSON.stringify({
      author: authorUrn,
      lifecycleState: "PUBLISHED",
      specificContent: {
        "com.linkedin.ugc.ShareContent": {
          shareCommentary: { text: p.body ?? "" },
          shareMediaCategory: "NONE",
        },
      },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    }),
  });
  return `linkedin post ${res.id ?? "published"}`;
}

/**
 * Any additional social platform added in Settings. The channel row holds the POST endpoint and
 * optional bearer token, so X, LinkedIn, Instagram, TikTok or a company gateway can be added later
 * without code changes. The task recipient is the channel key.
 */
async function socialPost(db: Conn | undefined, p: Payload) {
  if (!db) return "recorded only (social channels need the app database)";
  const key = (p.to ?? "").trim();
  const [channel] = key
    ? await rows<{ key: string; label: string; endpoint: string; token: string; active: number }>(db,
      "SELECT key,label,endpoint,token,active FROM social_channels WHERE key=?", [key])
    : await rows<{ key: string; label: string; endpoint: string; token: string; active: number }>(db,
      "SELECT key,label,endpoint,token,active FROM social_channels WHERE active=1 ORDER BY id LIMIT 1");
  if (!channel) return key ? `recorded only (social channel "${key}" is not set up)` : "recorded only (no social channel set up)";
  if (!channel.active) return `recorded only (social channel "${channel.key}" is switched off)`;
  if (!channel.endpoint) return `recorded only (social channel "${channel.key}" has no endpoint)`;
  const res = await call(channel.endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", "x-office-channel": channel.key,
      ...(channel.token ? { authorization: `Bearer ${channel.token}` } : {}) },
    body: JSON.stringify({ text: p.body ?? "", channel: channel.key, subject: p.subject ?? null,
      sentAt: new Date().toISOString() }),
  });
  return `${channel.label} posted${res.id ? ` ${res.id}` : ""}`;
}

export function connector(config: Config, db?: Conn): Connector {
  return {
    async execute(actionId, kind, payload) {
      if (kind === "draft_email" && config.MAIL_PROVIDER === "gmail") return gmailDraft(config, payload);
      if (kind === "draft_email" && config.MAIL_PROVIDER === "outlook") return outlookDraft(config, payload);
      if (kind === "send_whatsapp") return whatsappSend(config, payload, db, actionId);
      if (kind === "send_telegram") return telegramSend(config, payload, db);
      if (kind === "send_discord") return discordSend(config, payload, db);
      if (kind === "post_threads") return threadsPost(config, payload, db);
      if (kind === "post_x") return xPost(config, payload, db);
      if (kind === "post_linkedin") return linkedinPost(config, payload, db);
      if (kind === "send_social") return socialPost(db, payload);
      if (!config.WEBHOOK_URL) return "recorded only (no external system connected)";
      const body = JSON.stringify({ actionId, kind, payload, sentAt: new Date().toISOString() });
      await call(config.WEBHOOK_URL, { method: "POST", body, headers: {
        "content-type": "application/json", "idempotency-key": `action-${actionId}`,
        "x-signature": createHmac("sha256", config.WEBHOOK_SECRET!).update(body).digest("hex") } });
      return "delivered to webhook";
    },
  };
}
