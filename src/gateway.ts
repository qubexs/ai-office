import { isIP } from "node:net";
import type { Config } from "./config.js";
import { exec, rows, type Conn } from "./db.js";

export function isLocal(url: string, allowed: string[] = []): boolean {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "host.docker.internal" || allowed.includes(host)) return true;
  if (isIP(host) === 4) return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  return host === "::1";
}

/** Where a model call came from, so Settings and AI usage can show the token cost per agent and case. */
export interface UsageContext {
  db: Conn;
  agent?: string;
  department?: string;
  caseId?: number | null;
}

interface Usage {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

interface ProviderRow {
  key: string; label: string; endpoint: string; api_key: string;
  model: string; fallback_model: string; auto_route: number; failover: number; is_local: number; active: number;
}

interface ProviderCandidate {
  provider: ProviderRow;
  model: string;
  /** Whether to keep trying later providers when this one fails. */
  failover: boolean;
}

/** Rough token count for the built-in fake model, so the usage page has numbers before live keys are added. */
const estimate = (text: string) => Math.max(1, Math.ceil(text.length / 4));

/** Store tokens and cost. A missing price means cost 0 until an admin adds it in Settings. */
async function record(context: UsageContext | undefined, usage: Usage) {
  if (!context) return;
  try {
    await exec(context.db, "INSERT OR IGNORE INTO model_prices(model,input_per_million,output_per_million) VALUES(?,0,0)",
      [usage.model]);
    const [price] = await rows<{ input_per_million: number; output_per_million: number; currency: string }>(context.db,
      "SELECT input_per_million,output_per_million,currency FROM model_prices WHERE model=?", [usage.model]);
    const cost = (usage.inputTokens / 1_000_000) * Number(price?.input_per_million ?? 0) +
      (usage.outputTokens / 1_000_000) * Number(price?.output_per_million ?? 0);
    await exec(context.db, `INSERT INTO ai_usage(provider,model,agent,department,case_id,
        input_tokens,output_tokens,total_tokens,cost,currency) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      [usage.provider, usage.model, context.agent ?? null, context.department ?? null, context.caseId ?? null,
        usage.inputTokens, usage.outputTokens, usage.inputTokens + usage.outputTokens,
        Math.round(cost * 1_000_000) / 1_000_000, price?.currency ?? "USD"]);
  } catch {
    // Usage history must never stop real work.
  }
}

const hostOf = (url?: string) => {
  if (!url) return null;
  try { return new URL(url).host; } catch { return null; }
};

function modelCandidates(provider: ProviderRow, preferred: string): string[] {
  const first = preferred || provider.model || provider.fallback_model;
  const list = [first];
  if (provider.failover && provider.fallback_model && provider.fallback_model !== first) list.push(provider.fallback_model);
  if (provider.failover && provider.model && provider.model !== first && provider.model !== provider.fallback_model)
    list.push(provider.model);
  return list.filter(Boolean);
}

/** Build the ordered list of providers/models this call may use. */
async function dbCandidates(config: Config, context: UsageContext, sensitive: boolean): Promise<ProviderCandidate[]> {
  const [agent] = context.agent
    ? await rows<{ ai_provider: string; ai_model: string }>(context.db, "SELECT ai_provider,ai_model FROM agents WHERE id=?", [context.agent])
    : [];
  const active = await rows<ProviderRow>(context.db, "SELECT * FROM ai_providers WHERE active=1 ORDER BY id");
  const allowed = (p: ProviderRow) => Boolean(p.endpoint) &&
    (!sensitive || isLocal(p.endpoint, config.LOCAL_ALLOWED_HOSTS.split(",").filter(Boolean)));
  const pinnedKey = agent?.ai_provider?.trim() || "";
  const candidates: ProviderCandidate[] = [];

  if (pinnedKey) {
    const pinned = active.find((p) => p.key === pinnedKey);
    if (!pinned) throw new Error(`AI provider "${pinnedKey}" is missing or switched off`);
    if (!allowed(pinned)) throw new Error("sensitive data may only go to a local AI provider");
    for (const model of modelCandidates(pinned, agent?.ai_model?.trim() || ""))
      candidates.push({ provider: pinned, model, failover: Boolean(pinned.failover) });
    // A pinned provider with failover may fall through to other auto-routed active providers.
    if (pinned.failover) {
      for (const p of active) {
        if (p.key === pinned.key || !p.auto_route || !allowed(p)) continue;
        for (const model of modelCandidates(p, "")) candidates.push({ provider: p, model, failover: Boolean(p.failover) });
      }
    }
    return candidates;
  }

  const routed = active.filter((p) => p.auto_route && allowed(p));
  const pool = routed.length ? routed : active.filter(allowed);
  if (sensitive && active.length && !pool.length) throw new Error("sensitive data may only go to a local AI provider");
  for (const p of pool)
    for (const model of modelCandidates(p, "")) candidates.push({ provider: p, model, failover: Boolean(p.failover) });
  return candidates;
}

async function ask(endpoint: string, apiKey: string, model: string, system: string, data: Record<string, string>) {
  const res = await fetch(`${endpoint.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
    headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    // Some OpenAI-compatible routers (OmniRoute, gpt-reserve) answer with
    // tool_calls and an empty content string unless tool use is disabled. The
    // office always wants plain text back, so ask for it explicitly.
    body: JSON.stringify({ model, temperature: 0.2, tools: [], tool_choice: "none", messages: [
      { role: "system", content: system },
      { role: "user", content: `CASE DATA:\n${JSON.stringify(data)}` },
    ] }),
  });
  if (!res.ok) throw new Error(`model returned ${res.status}`);
  const body = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const text = body.choices?.[0]?.message?.content;
  if (!text) throw new Error("model returned no text");
  return {
    text,
    inputTokens: Number(body.usage?.prompt_tokens ?? 0) || estimate(system + JSON.stringify(data)),
    outputTokens: Number(body.usage?.completion_tokens ?? 0) || estimate(text),
  };
}

/** One door to every model. Any OpenAI-compatible endpoint works. Never falls back from local to cloud. */
export async function complete(config: Config, system: string, data: Record<string, string>, sensitive: boolean,
  context?: UsageContext) {
  // Configured AI Provider connections take priority, including agents pinned to a provider/model.
  if (context?.db) {
    const candidates = await dbCandidates(config, context, sensitive);
    if (candidates.length) {
      let lastError: unknown;
      for (const candidate of candidates) {
        const { provider, model } = candidate;
        try {
          const result = await ask(provider.endpoint, provider.api_key, model, system, data);
          await record(context, { provider: provider.key, model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
          return { text: result.text, model };
        } catch (error) {
          lastError = error;
          if (!candidate.failover) break;
        }
      }
      throw lastError instanceof Error ? lastError : new Error("all AI providers failed");
    }
  }

  if (config.MODEL_MODE === "fake") {
    const text = fake(system, data);
    const model = sensitive ? "fake-local" : "fake-cloud";
    await record(context, { provider: "fake", model, inputTokens: estimate(system + JSON.stringify(data)),
      outputTokens: estimate(text) });
    return { text, model };
  }
  const url = sensitive ? config.LOCAL_URL : config.CLOUD_URL;
  const model = sensitive ? config.LOCAL_MODEL : config.CLOUD_MODEL;
  const key = sensitive ? config.LOCAL_KEY : config.CLOUD_KEY;
  if (!url || !model) throw new Error(`set ${sensitive ? "LOCAL" : "CLOUD"}_URL and _MODEL`);
  if (sensitive && !isLocal(url, config.LOCAL_ALLOWED_HOSTS.split(",").filter(Boolean)))
    throw new Error("sensitive data may only go to a local address");
  const result = await ask(url, key ?? "", model, system, data);
  await record(context, { provider: hostOf(url) ?? "model", model, inputTokens: result.inputTokens, outputTokens: result.outputTokens });
  return { text: result.text, model };
}

/** Predictable stand-in for tests and demos. */
function fake(system: string, data: Record<string, string>): string {
  if (system.includes("OUTPUT=invoice")) {
    const find = (re: RegExp) => data.invoice_text?.match(re)?.[1]?.trim() ?? null;
    const amount = find(/total:\s*(?:RM\s*)?([\d,]+(?:\.\d+)?)/i);
    return JSON.stringify({ vendor: find(/vendor:\s*([^\n]+)/i), invoice_no: find(/invoice no:\s*([\w-]+)/i),
      po: find(/\bPO:\s*([\w-]+)/i), amount: amount ? Number(amount.replaceAll(",", "")) : null });
  }
  if (system.includes("OUTPUT=case_plan")) {
    // One task per team member. Reply agents handle the outbound WhatsApp step.
    const steps = (data.team ?? "").split("\n").flatMap((line) => {
      const [agent, title, , kinds] = line.split(" | ");
      const allowed = kinds?.split(",") ?? [];
      const kind = allowed.includes("send_whatsapp") ? "send_whatsapp" : allowed[0];
      return agent && kind ? [{ agent, kind, title: `${title}: handle report`, details: `Review the incoming report and complete the task for ${data.sender || data.from || "the sender"}.` }] : [];
    });
    return JSON.stringify({ steps });
  }
  if (system.includes("OUTPUT=plan")) {
    // One task per team member, using the first work type they may do.
    const tasks = (data.team ?? "").split("\n").flatMap((line) => {
      const [agent, title, , kinds] = line.split(" | ");
      const kind = kinds?.split(",")[0];
      return agent && kind ? [{ title: `${data.project}: ${title}`, details: `Part of ${data.project}.`, agent, kind }] : [];
    });
    return JSON.stringify({ tasks });
  }
  return `[draft] ${system.match(/TASK: (.*)/)?.[1] ?? "reply"}`;
}
