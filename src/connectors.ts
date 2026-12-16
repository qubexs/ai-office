import { createHmac } from "node:crypto";
import type { Config } from "./config.js";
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
async function whatsappSend(c: Config, p: Payload) {
  if (!c.WHATSAPP_TOKEN || !c.WHATSAPP_PHONE_NUMBER_ID) return "recorded only (WhatsApp not configured)";
  const to = (p.to ?? "").replace(/[^\d]/g, "");
  const res = await call(`https://graph.facebook.com/v20.0/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST", headers: { authorization: `Bearer ${c.WHATSAPP_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: p.body ?? "" } }),
  });
  return `whatsapp message ${res.messages?.[0]?.id ?? "sent"}`;
}

export function connector(config: Config): Connector {
  return {
    async execute(actionId, kind, payload) {
      if (kind === "draft_email" && config.MAIL_PROVIDER === "gmail") return gmailDraft(config, payload);
      if (kind === "draft_email" && config.MAIL_PROVIDER === "outlook") return outlookDraft(config, payload);
      if (kind === "send_whatsapp") return whatsappSend(config, payload);
      if (!config.WEBHOOK_URL) return "recorded only (no external system connected)";
      const body = JSON.stringify({ actionId, kind, payload, sentAt: new Date().toISOString() });
      await call(config.WEBHOOK_URL, { method: "POST", body, headers: {
        "content-type": "application/json", "idempotency-key": `action-${actionId}`,
        "x-signature": createHmac("sha256", config.WEBHOOK_SECRET!).update(body).digest("hex") } });
      return "delivered to webhook";
    },
  };
}
