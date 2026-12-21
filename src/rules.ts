import type { Agent, Kind, Level } from "./office.js";

const DRAFT: Kind[] = ["draft_email", "draft_document", "draft_invite"];
const REVERSIBLE: Kind[] = ["file_document", "create_task", "update_crm"];
const ALWAYS_HUMAN: Kind[] = ["post_entry", "payment", "bank_change", "delete"];
export const SPOT_CHECK_EVERY = 10;

export type Verdict = "auto" | "approve" | "deny";

export function decide(agent: Agent, kind: Kind, level: Level, templated = false, sequence = 0): Verdict {
  if (!agent.may.includes(kind)) return "deny";
  if (ALWAYS_HUMAN.includes(kind)) return "approve";
  if (DRAFT.includes(kind)) return "auto";
  if (REVERSIBLE.includes(kind) && level !== "trainee") return "auto";
  if ((kind === "send_email" || kind === "send_telegram" || kind === "send_discord" || kind === "post_threads" || kind === "post_x" || kind === "post_linkedin" || kind === "send_social") && level === "senior" && templated)
    return sequence % SPOT_CHECK_EVERY === 0 ? "approve" : "auto";
  return "approve";
}

export interface Payload {
  to?: string; subject?: string; body?: string;
  vendor?: string | null; invoice_no?: string | null; po?: string | null; amount?: number | null;
}
export interface PurchaseOrder { vendor: string; amount: number }

export function review(kind: Kind, p: Payload, order?: PurchaseOrder, alreadyPosted = false): string[] {
  const problems: string[] = [];
  const text = p.body ?? "";
  if (p.body !== undefined && !text.trim()) problems.push("empty text");
  if (/\{\w+\}|\[(?:name|date|amount|client)\]|TODO/i.test(text)) problems.push("unfilled placeholder");
  if (kind === "draft_email" || kind === "send_email") {
    if (!/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(p.to ?? "")) problems.push("recipient is not one valid address");
    if (/\b\d[\d -]{8,}\d\b/.test(text)) problems.push("text contains what looks like an account number");
    if (/[\r\n]/.test(p.subject ?? "")) problems.push("subject has a line break");
  }
  if (kind === "send_whatsapp") {
    const to = (p.to ?? "").trim();
    // Accept a normal phone number or a WhatsApp JID (phone@c.us / privacy@lid)
    // so linked-device chats, including LID chats, can be replied to.
    const isJid = /^\d{5,20}@(?:c\.us|lid)$/.test(to);
    if (!isJid && !/^\+?[0-9][0-9 ()-]{5,20}$/.test(to)) problems.push("recipient is not one valid phone number");
    if (text.length > 4000) problems.push("WhatsApp text is longer than 4000 characters");
  }
  if (kind === "send_telegram") {
    if (!/^(@[A-Za-z][A-Za-z0-9_]{3,31}|-?\d{5,20})$/.test((p.to ?? "").trim()))
      problems.push("recipient is not one Telegram chat id or @channel");
    if (text.length > 4096) problems.push("Telegram text is longer than 4096 characters");
  }
  if (kind === "send_discord") {
    if (!/^\d{5,25}$/.test((p.to ?? "").trim()))
      problems.push("recipient is not one Discord channel id");
    if (text.length > 2000) problems.push("Discord text is longer than 2000 characters");
  }
  if (kind === "post_threads") {
    if (!text.trim()) problems.push("Threads post is empty");
    if (text.length > 500) problems.push("Threads posts are limited to 500 characters");
  }
  if (kind === "post_x") {
    if (!text.trim()) problems.push("Tweet is empty");
    if (text.length > 280) problems.push("Tweets are limited to 280 characters");
  }
  if (kind === "post_linkedin") {
    if (!text.trim()) problems.push("LinkedIn post is empty");
    if (text.length > 3000) problems.push("LinkedIn posts are limited to 3000 characters");
  }
  if (kind === "send_social") {
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test((p.to ?? "").trim()))
      problems.push("choose one social channel (its key from Settings)");
    if (!text.trim()) problems.push("social post is empty");
    if (text.length > 5000) problems.push("social post is longer than 5000 characters");
  }
  if (kind === "post_entry") {
    for (const field of ["vendor", "invoice_no", "po", "amount"] as const) if (!p[field]) problems.push(`missing ${field}`);
    if (!order) problems.push("purchase order not found");
    else {
      if (p.vendor && order.vendor.trim().toLowerCase() !== p.vendor.trim().toLowerCase())
        problems.push("vendor differs from the purchase order");
      if (p.amount && Math.round(p.amount * 100) !== Math.round(order.amount * 100))
        problems.push("amount differs from the purchase order");
    }
    if (alreadyPosted) problems.push("this invoice was already posted");
  }
  return problems;
}
