/** WhatsApp Cloud API webhook parsing and message -> case ingestion. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { audit, exec, rows, tx, type Conn, type Db } from "./db.js";
import { openCase } from "./engine.js";

export interface IncomingWhatsApp {
  messageId: string;
  from: string;
  name: string;
  body: string;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function verifyWhatsAppSignature(raw: Buffer, header: string | string[] | undefined, secret: string) {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value?.startsWith("sha256=")) return false;
  const hex = value.slice("sha256=".length).trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(Buffer.from(hex, "hex"), expected);
}

/** Reads text-like Cloud API messages from the webhook envelope, keeping WhatsApp's message id. */
export function parseWhatsAppWebhook(payload: unknown): IncomingWhatsApp[] {
  const out: IncomingWhatsApp[] = [];
  if (!payload || typeof payload !== "object") return out;
  const entryList = (payload as { entry?: unknown }).entry;
  if (!Array.isArray(entryList)) return out;
  for (const entry of entryList) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: unknown })?.value as {
        messages?: unknown; contacts?: unknown;
      } | undefined;
      if (!value || !Array.isArray(value.messages)) continue;
      const names = new Map<string, string>();
      if (Array.isArray(value.contacts)) {
        for (const contact of value.contacts) {
          const c = contact as { wa_id?: unknown; profile?: { name?: unknown } };
          if (c.wa_id) names.set(String(c.wa_id), text(c.profile?.name));
        }
      }
      for (const raw of value.messages) {
        const m = raw as Record<string, any>;
        if (!m?.id || !m?.from) continue;
        const type = text(m.type);
        let body = "";
        if (type === "text") body = text(m.text?.body);
        else if (type === "button") body = text(m.button?.text);
        else if (type === "interactive") body = text(m.interactive?.button_reply?.title) || text(m.interactive?.list_reply?.title);
        else if (type === "image" || type === "video" || type === "document") body = text(m[type]?.caption) || `[${type} received]`;
        else if (type === "audio") body = "[audio received]";
        else if (type === "location") body = `[location received] ${m.location?.latitude ?? ""},${m.location?.longitude ?? ""}`.trim();
        if (!body.trim()) continue;
        const from = String(m.from).trim().slice(0, 40);
        out.push({
          messageId: String(m.id).trim().slice(0, 190),
          from,
          name: (names.get(String(m.from)) || "").trim().slice(0, 120),
          body: body.trim().slice(0, 4000),
        });
      }
    }
  }
  return out;
}

/** Cases need a user row for created_by; this locked integration account is never able to sign in. */
async function integrationUserId(c: Conn) {
  const email = "whatsapp@office.local";
  const found = await rows<{ id: number }>(c, "SELECT id FROM users WHERE email=?", [email]);
  if (found[0]) return found[0].id;
  await exec(c, "INSERT OR IGNORE INTO users(email,password_hash,role,department,floor,active) VALUES(?,?,?,?,?,0)",
    [email, "locked", "staff", "communications", "*"]);
  const [created] = await rows<{ id: number }>(c, "SELECT id FROM users WHERE email=?", [email]);
  return created!.id;
}

/**
 * Stores the incoming message once (WhatsApp retries webhooks) and opens the whatsapp_report case.
 * Returns null when this message id was already received.
 */
export async function ingestWhatsAppMessage(db: Db, message: IncomingWhatsApp,
  options: { floor: string; actor?: string }): Promise<number | null> {
  const from = message.from.trim();
  const body = message.body.trim();
  if (!from || !body) throw new Error("WhatsApp message needs a sender and text");
  const actor = options.actor ?? "whatsapp";
  return tx(db, async (c) => {
    const inserted = await exec(c,
      "INSERT OR IGNORE INTO whatsapp_messages(message_id,from_phone,sender_name,body) VALUES(?,?,?,?)",
      [message.messageId, from, message.name.trim().slice(0, 120), body]);
    if (!inserted.affectedRows) return null;
    const userId = await integrationUserId(c);
    const caseId = await openCase(c, "whatsapp_report",
      { from, name: message.name.trim() || from, message: body }, userId, actor, options.floor);
    await exec(c, "UPDATE whatsapp_messages SET case_id=? WHERE message_id=?", [caseId, message.messageId]);
    await audit(c, caseId, actor, "whatsapp_received", { messageId: message.messageId, from, floor: options.floor });
    return caseId;
  });
}
