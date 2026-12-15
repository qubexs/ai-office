import { isIP } from "node:net";
import type { Config } from "./config.js";

export function isLocal(url: string, allowed: string[] = []): boolean {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "host.docker.internal" || allowed.includes(host)) return true;
  if (isIP(host) === 4) return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  return host === "::1";
}

/** One door to every model. Any OpenAI-compatible endpoint works. Never falls back from local to cloud. */
export async function complete(config: Config, system: string, data: Record<string, string>, sensitive: boolean) {
  if (config.MODEL_MODE === "fake") return { text: fake(system, data), model: sensitive ? "fake-local" : "fake-cloud" };
  const url = sensitive ? config.LOCAL_URL : config.CLOUD_URL;
  const model = sensitive ? config.LOCAL_MODEL : config.CLOUD_MODEL;
  const key = sensitive ? config.LOCAL_KEY : config.CLOUD_KEY;
  if (!url || !model) throw new Error(`set ${sensitive ? "LOCAL" : "CLOUD"}_URL and _MODEL`);
  if (sensitive && !isLocal(url, config.LOCAL_ALLOWED_HOSTS.split(",").filter(Boolean)))
    throw new Error("sensitive data may only go to a local address");
  const res = await fetch(`${url.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ model, temperature: 0.2, messages: [
      { role: "system", content: system },
      { role: "user", content: `CASE DATA:\n${JSON.stringify(data)}` },
    ] }),
  });
  if (!res.ok) throw new Error(`model returned ${res.status}`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = body.choices?.[0]?.message?.content;
  if (!text) throw new Error("model returned no text");
  return { text, model };
}

/** Predictable stand-in for tests and demos. */
function fake(system: string, data: Record<string, string>): string {
  if (system.includes("OUTPUT=invoice")) {
    const find = (re: RegExp) => data.invoice_text?.match(re)?.[1]?.trim() ?? null;
    const amount = find(/total:\s*(?:RM\s*)?([\d,]+(?:\.\d+)?)/i);
    return JSON.stringify({ vendor: find(/vendor:\s*([^\n]+)/i), invoice_no: find(/invoice no:\s*([\w-]+)/i),
      po: find(/\bPO:\s*([\w-]+)/i), amount: amount ? Number(amount.replaceAll(",", "")) : null });
  }
  return `[draft] ${system.match(/TASK: (.*)/)?.[1] ?? "reply"}`;
}
