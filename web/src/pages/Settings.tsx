import { useState } from "react";
import { api, type AdminChannel, type AIProvider, type ExtensionModule, type ModelPrice, type SettingsData } from "../api";
import type { Report } from "../App";
import { AI_PROVIDER_PRESETS, type AIProviderPreset } from "../aiProviderPresets";
import { EXTENSION_PRESETS, type ExtensionPreset } from "../extensionPresets";
import { SOCIAL_PRESETS as PRESETS } from "../socialPresets";
import { Modal, Pill, sentence, when } from "../ui";
import { useData, useList } from "../useList";

type SettingsTab = "ai" | "social" | "integrations" | "general" | "advanced";

function Status({ ok, label }: { ok: boolean; label: string }) {
  return <Pill tone={ok ? "ok" : "idle"}>{label}: {ok ? "ready" : "not set"}</Pill>;
}

function PriceRow({ price, report, reload }: { price: ModelPrice; report: Report; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api("/model-prices", { model: price.model, input: f.get("input"), output: f.get("output"), currency: "USD" });
      reload();
    } catch (error) { report(error); } finally { setBusy(false); }
  }
  return (
    <form className="price-row" onSubmit={save}>
      <strong>{price.model}</strong>
      <label>Input $ / 1M<input name="input" type="number" step="0.0001" min="0" defaultValue={price.input} required /></label>
      <label>Output $ / 1M<input name="output" type="number" step="0.0001" min="0" defaultValue={price.output} required /></label>
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}

function ChannelDialog({ channel, preset, onClose, done }: {
  channel?: AdminChannel; preset?: (typeof PRESETS)[number]; onClose: () => void; done: () => void;
}) {
  return (
    <Modal title={channel ? `Edit ${channel.label}` : "Add a social channel"} submit={channel ? "Save channel" : "Add channel"}
      onClose={onClose} onSubmit={(f) => api(channel ? `/social-channels/${channel.id}` : "/social-channels", {
        ...(channel ? {} : { key: String(f.get("key") ?? "").trim().toLowerCase() }),
        label: f.get("label"), endpoint: f.get("endpoint"), token: f.get("token"), active: f.has("active"),
      }).then(done)}>
      {!channel && (
        <label>Channel key<input name="key" defaultValue={preset?.key} maxLength={40} required autoFocus
          pattern="[a-z0-9][a-z0-9_-]*" placeholder="linkedin" />
          <small className="hint">This key is the recipient when you give an agent a social task.</small></label>
      )}
      <label>Name<input name="label" defaultValue={channel?.label ?? preset?.label} maxLength={80} required placeholder="LinkedIn page" /></label>
      <label>POST endpoint<input name="endpoint" defaultValue={channel?.endpoint ?? ""} maxLength={500}
        placeholder="https://api.example.com/posts" />
        <small className="hint">{preset?.hint ?? "Any endpoint that accepts JSON { text, channel }."} Your endpoint should ignore requests with test=true.</small></label>
      <label>Bearer token<input name="token" type="password" maxLength={4000} autoComplete="new-password"
        placeholder={channel?.tokenSet ? `Saved ${channel.tokenHint} — leave blank to keep` : "Optional"} /></label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={channel ? channel.active : true} />Switched on</label>
      <p className="hint">Add as many channels as you need: X, LinkedIn, Instagram, Facebook, TikTok, a company blog, or your own gateway. No code change is needed.</p>
    </Modal>
  );
}

function AIProviderDialog({ provider, preset, onClose, done, report }: {
  provider?: AIProvider; preset?: AIProviderPreset; onClose: () => void; done: () => void; report: Report;
}) {
  const [modelList, setModelList] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);

  async function fetchModels(formElement: HTMLFormElement) {
    const endpoint = (formElement.elements.namedItem("endpoint") as HTMLInputElement)?.value;
    const apiKey = (formElement.elements.namedItem("apiKey") as HTMLInputElement)?.value;
    if (!endpoint) { alert("Enter an endpoint first."); return; }
    setFetching(true);
    try {
      // Temporary test fetch or fetch via server if editing
      if (provider) {
        const res = await api<{ ok: boolean; models?: string[]; error?: string }>(`/ai-providers/${provider.id}/models`, {});
        if (res.ok && res.models) { setModelList(res.models); } else { alert(res.error ?? "Could not fetch models"); }
      } else {
        const res = await fetch(`${endpoint.replace(/\/$/, "")}/models`, {
          headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { data?: { id?: string }[]; models?: { id?: string }[] };
          const list = (data.data ?? data.models ?? []).map((m) => m.id).filter(Boolean) as string[];
          setModelList(list);
        } else { alert(`Endpoint returned ${res.status}`); }
      }
    } catch (e) { alert((e as Error).message); } finally { setFetching(false); }
  }

  return (
    <Modal title={provider ? `Edit ${provider.label}` : "Add AI provider connection"} submit={provider ? "Save provider" : "Add provider"}
      onClose={onClose} onSubmit={(f) => api(provider ? `/ai-providers/${provider.id}` : "/ai-providers", {
        ...(provider ? {} : { key: String(f.get("key") ?? "").trim().toLowerCase() }),
        label: f.get("label"), endpoint: f.get("endpoint"), apiKey: f.get("apiKey"),
        model: f.get("model"), fallbackModel: f.get("fallbackModel"),
        autoRoute: f.has("autoRoute"), failover: f.has("failover"), isLocal: f.has("isLocal"), active: f.has("active"),
      }).then(done)}>
      {!provider && (
        <label>Provider key<input name="key" defaultValue={preset?.key} maxLength={40} required autoFocus
          pattern="[a-z0-9][a-z0-9_-]*" placeholder="openai" />
          <small className="hint">Unique key for routing and agent configuration.</small></label>
      )}
      <label>Name<input name="label" defaultValue={provider?.label ?? preset?.label} maxLength={80} required placeholder="OpenAI GPT-4o" /></label>
      <label>API Endpoint URL<input name="endpoint" defaultValue={provider?.endpoint ?? preset?.endpoint ?? ""} maxLength={500} required
        placeholder="https://api.openai.com/v1" />
        <small className="hint">Any OpenAI-compatible base URL (OpenAI, Anthropic LiteLLM, OpenRouter, Ollama, LM Studio).</small></label>
      <label>API Key / Token<input name="apiKey" type="password" maxLength={4000} autoComplete="new-password"
        placeholder={provider?.keySet ? `Saved ${provider.keyHint} — leave blank to keep` : "sk-..."} /></label>
      <div className="row" style={{ alignItems: "flex-end", gap: 8 }}>
        <label style={{ flex: 1 }}>Primary Model<input name="model" list="fetched-models" defaultValue={provider?.model ?? preset?.model ?? ""} maxLength={120} required placeholder="gpt-4o-mini" /></label>
        <button type="button" disabled={fetching} onClick={(e) => {
          const form = e.currentTarget.form;
          if (form) void fetchModels(form);
        }}>{fetching ? "Fetching…" : "Auto-fetch models"}</button>
      </div>
      <datalist id="fetched-models">{modelList.map((m) => <option key={m} value={m} />)}</datalist>
      <label>Fallback / Failover Model<input name="fallbackModel" defaultValue={provider?.fallbackModel ?? preset?.fallbackModel ?? ""} maxLength={120}
        placeholder="gpt-3.5-turbo" />
        <small className="hint">Automatically failover to this model if the primary model errors or rate-limits.</small></label>
      <label className="check"><input type="checkbox" name="autoRoute" defaultChecked={provider ? provider.autoRoute : true} />Enable auto-route &amp; load balancing</label>
      <label className="check"><input type="checkbox" name="failover" defaultChecked={provider ? provider.failover : true} />Enable automatic failover on error</label>
      <label className="check"><input type="checkbox" name="isLocal" defaultChecked={provider ? provider.isLocal : preset?.isLocal ?? false} />Local model provider (restricted to sensitive / finance work)</label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={provider ? provider.active : true} />Switched on</label>
      <p className="hint">Connected AI providers can be linked to specific agents, departments, or used as global office models with auto-sync and failover.</p>
    </Modal>
  );
}

function ExtensionDialog({ module, preset, onClose, done }: {
  module?: ExtensionModule; preset?: ExtensionPreset; onClose: () => void; done: () => void;
}) {
  const categories = ["automation", "messaging", "collaboration", "crm", "docs", "storage", "calendar", "productivity", "finance", "ai", "custom"];
  const moduleConfig = module?.config && Object.keys(module.config).length ? JSON.stringify(module.config, null, 2) : "";
  return (
    <Modal title={module ? `Edit ${module.label}` : "Add an extension module"} submit={module ? "Save module" : "Add module"}
      onClose={onClose} onSubmit={(f) => api(module ? `/extensions/${module.id}` : "/extensions", {
        ...(module ? {} : { key: String(f.get("key") ?? "").trim().toLowerCase() }),
        label: f.get("label"), category: f.get("category"), description: f.get("description"),
        endpoint: f.get("endpoint"), token: f.get("token"), secret: f.get("secret"),
        events: String(f.get("events") ?? ""), config: String(f.get("config") ?? "{}"), active: f.has("active"),
      }).then(done)}>
      {!module && (
        <label>Module key<input name="key" defaultValue={preset?.key} maxLength={40} required autoFocus
          pattern="[a-z0-9][a-z0-9_-]*" placeholder="slack" />
          <small className="hint">A unique id for this module, used in event payloads and logs.</small></label>
      )}
      <label>Name<input name="label" defaultValue={module?.label ?? preset?.label} maxLength={80} required placeholder="Slack notifications" /></label>
      <label>Category<input name="category" list="extension-categories" defaultValue={module?.category ?? preset?.category ?? "custom"}
        maxLength={40} placeholder="automation" /></label>
      <datalist id="extension-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <label>Description<input name="description" defaultValue={module?.description ?? preset?.description ?? ""}
        maxLength={300} placeholder="What this module connects to" /></label>
      <label>POST endpoint<input name="endpoint" defaultValue={module?.endpoint ?? ""} maxLength={500}
        placeholder="https://hooks.example.com/office" />
        <small className="hint">{preset?.hint ?? "Any endpoint that accepts JSON { test, extension, event, config }."} Your endpoint should ignore requests with test=true.</small></label>
      <label>Bearer token<input name="token" type="password" maxLength={4000} autoComplete="new-password"
        placeholder={module?.tokenSet ? `Saved ${module.tokenHint} — leave blank to keep` : "Optional"} /></label>
      <label>Signing secret<input name="secret" type="password" maxLength={4000} autoComplete="new-password"
        placeholder={module?.secretSet ? `Saved ${module.secretHint} — leave blank to keep` : "Optional — sent as x-office-secret"} /></label>
      <label>Subscribed events<input name="events" defaultValue={module ? module.events.join(", ") : preset?.events ?? ""}
        maxLength={500} placeholder="case.done, task.done, * " />
        <small className="hint">Comma-separated event names, or <code>*</code> for everything. New features can emit events without schema changes.</small></label>
      <label>JSON config<textarea name="config" rows={3} defaultValue={moduleConfig}
        placeholder={'{ "channel": "#ops", "format": "compact" }'} /></label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={module ? module.active : true} />Switched on</label>
      <p className="hint">Modules are stored in SQLite and can be added, edited, tested or removed at any time — no code change or redeploy needed.</p>
    </Modal>
  );
}

const TABS: { key: SettingsTab; label: string; sub: string }[] = [
  { key: "ai", label: "AI Providers", sub: "Models & routing" },
  { key: "social", label: "Social Media", sub: "Channels & platforms" },
  { key: "integrations", label: "Extensions", sub: "Modules, mail & webhooks" },
  { key: "general", label: "General", sub: "Office & sign-in" },
  { key: "advanced", label: "Advanced", sub: "System & limits" },
];

export function Settings({ report }: { report: Report }) {
  const [tab, setTab] = useState<SettingsTab>("ai");
  const [data, reload] = useData<SettingsData>("/settings", report);
  const [dialog, setDialog] = useState<{ channel?: AdminChannel; preset?: (typeof PRESETS)[number] }>();
  const [tested, setTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [aiProviders, reloadAiProviders] = useList<AIProvider>("/ai-providers", report);
  const [aiDialog, setAiDialog] = useState<{ provider?: AIProvider; preset?: AIProviderPreset }>();
  const [aiTested, setAiTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [extensions, reloadExtensions] = useList<ExtensionModule>("/extensions", report);
  const [extDialog, setExtDialog] = useState<{ module?: ExtensionModule; preset?: ExtensionPreset }>();
  const [extTested, setExtTested] = useState<Record<number, { ok: boolean; text: string }>>({});

  if (!data) return <p>Loading settings…</p>;

  async function test(channel: AdminChannel) {
    setTested((t) => ({ ...t, [channel.id]: { ok: true, text: "Sending a test…" } }));
    try {
      const answer = await api<{ ok: boolean; note?: string; error?: string; status?: number }>(`/social-channels/${channel.id}/test`, {});
      setTested((t) => ({ ...t, [channel.id]: { ok: answer.ok,
        text: answer.ok ? answer.note ?? "The endpoint answered." : answer.error ?? answer.note ?? "The endpoint did not answer." } }));
    } catch (error) {
      setTested((t) => ({ ...t, [channel.id]: { ok: false, text: (error as Error).message } }));
    }
  }

  async function testAIProvider(provider: AIProvider) {
    setAiTested((t) => ({ ...t, [provider.id]: { ok: true, text: "Testing connection…" } }));
    try {
      const answer = await api<{ ok: boolean; note?: string; error?: string; status?: number }>(`/ai-providers/${provider.id}/test`, {});
      setAiTested((t) => ({ ...t, [provider.id]: { ok: answer.ok,
        text: answer.ok ? answer.note ?? "Connected successfully." : answer.error ?? "Connection failed." } }));
    } catch (error) {
      setAiTested((t) => ({ ...t, [provider.id]: { ok: false, text: (error as Error).message } }));
    }
  }

  async function testExtension(module: ExtensionModule) {
    setExtTested((t) => ({ ...t, [module.id]: { ok: true, text: "Sending a test…" } }));
    try {
      const answer = await api<{ ok: boolean; note?: string; error?: string; status?: number }>(`/extensions/${module.id}/test`, {});
      setExtTested((t) => ({ ...t, [module.id]: { ok: answer.ok,
        text: answer.ok ? answer.note ?? "The endpoint answered." : answer.error ?? answer.note ?? "The endpoint did not answer." } }));
    } catch (error) {
      setExtTested((t) => ({ ...t, [module.id]: { ok: false, text: (error as Error).message } }));
    }
  }

  const { ai, integrations, signIn } = data;
  const models = [...new Set(data.prices.map((p) => p.model))];
  const connectedChannels = data.channels.filter((c) => c.active).length;
  const activeExtensions = extensions?.filter((m) => m.active).length ?? 0;
  const activeProviders = aiProviders?.filter((p) => p.active).length ?? 0;

  return (
    <>
      <div className="heading">
        <p className="muted">Configure AI providers, social platforms, extensions, sign-in and office settings. Secrets stay on the server; this page only shows whether they are set.</p>
        <button onClick={() => { void reload(); void reloadAiProviders(); void reloadExtensions(); }}>Refresh</button>
      </div>

      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((item) => (
          <button key={item.key} type="button" role="tab" aria-selected={tab === item.key}
            className={`settings-tab ${tab === item.key ? "on" : ""}`} onClick={() => setTab(item.key)}>
            <strong>{item.label}</strong>
            <small>{item.sub}</small>
            {item.key === "ai" && activeProviders > 0 && <span className="tab-count">{activeProviders}</span>}
            {item.key === "social" && connectedChannels > 0 && <span className="tab-count">{connectedChannels}</span>}
            {item.key === "integrations" && activeExtensions > 0 && <span className="tab-count">{activeExtensions}</span>}
          </button>
        ))}
      </div>

      {tab === "ai" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>Manage AI provider connections</h3>
              <button className="primary" onClick={() => setAiDialog({})}>Add AI provider</button>
            </div>
            <p className="hint">Connect multiple cloud and local AI endpoints with auto-fetch models, auto-sync, auto-routing load balancing, and automatic failover. Assign providers to agents or use them globally.</p>
            <div className="preset-row">
              {AI_PROVIDER_PRESETS.map((preset) => (
                <button key={preset.key} type="button" onClick={() => setAiDialog({ preset })}>+ {preset.label}</button>
              ))}
            </div>
            {aiProviders === undefined ? <p className="report-empty">Loading AI providers…</p> : aiProviders.length ? (
              <div className="channel-list">
                {aiProviders.map((p) => (
                  <div key={p.id} className={`channel extension ${p.active ? "" : "off"}`}>
                    <div>
                      <div className="row">
                        <strong>{p.label}</strong>
                        <Pill tone={p.active ? "ok" : "idle"}>{p.active ? (p.isLocal ? "Local model" : "Cloud model") : "Switched off"}</Pill>
                        {p.autoRoute && <Pill tone="info">Auto-route</Pill>}
                        {p.failover && <Pill tone="info">Failover</Pill>}
                      </div>
                      <small className="agent-id">key: {p.key} · endpoint: {p.endpoint}</small>
                      <small>Model: <strong>{p.model || "not set"}</strong> {p.fallbackModel ? `· Fallback: ${p.fallbackModel}` : ""} · {p.keySet ? `API key saved ${p.keyHint}` : "No API key"}</small>
                      {aiTested[p.id] && <small className={aiTested[p.id].ok ? "ok-text" : "error"}>{aiTested[p.id].text}</small>}
                    </div>
                    <div className="row">
                      <button onClick={() => void testAIProvider(p)}>Test &amp; Sync</button>
                      <button onClick={() => api(`/ai-providers/${p.id}/toggle`, {}).then(() => void reloadAiProviders(), report)}>{p.active ? "Disable" : "Enable"}</button>
                      <button onClick={() => setAiDialog({ provider: p })}>Edit</button>
                      <button onClick={() => window.confirm(`Delete the ${p.label} provider?`) &&
                        api(`/ai-providers/${p.id}/delete`, {}).then(() => void reloadAiProviders(), report)}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="report-empty">No extra AI providers configured. Add OpenAI, Anthropic, OpenRouter, Ollama or LM Studio above.</p>}
          </section>

          <section className="card">
            <div className="card-head">
              <h3>Environment AI configuration (.env)</h3>
              <Pill tone={ai.mode === "live" ? "ok" : "warn"}>{sentence(ai.mode)} mode</Pill>
            </div>
            <div className="columns settings-columns">
              <div className="provider-card">
                <div className="card-head"><h4>Cloud model (.env)</h4><Pill tone={ai.cloud.configured ? "ok" : "idle"}>{ai.cloud.configured ? "configured" : "not set"}</Pill></div>
                <div className="status-line">
                  <span>Endpoint</span>
                  <strong>{ai.cloud.host ?? "set CLOUD_URL"}</strong>
                  <small>Model: {ai.cloud.model ?? "not set"} · {ai.cloud.keySet ? "API key set" : "no API key"}</small>
                </div>
                <p className="hint">Used for general office work. Any OpenAI-compatible endpoint works (LiteLLM, OmniRoute, OpenAI, OpenRouter, Ollama).</p>
              </div>
              <div className="provider-card">
                <div className="card-head"><h4>Local model (.env)</h4><Pill tone={ai.local.configured ? "ok" : "idle"}>{ai.local.configured ? "configured" : "not set"}</Pill></div>
                <div className="status-line">
                  <span>Endpoint</span>
                  <strong>{ai.local.host ?? "set LOCAL_URL"}</strong>
                  <small>Model: {ai.local.model ?? "not set"} · {ai.local.keySet ? "API key set" : "no API key"} · Allowed hosts: {ai.local.allowedHosts || "localhost only"}</small>
                </div>
                <p className="hint">Sensitive and finance work never leaves this address.</p>
              </div>
            </div>
            <p className="hint" style={{ marginTop: 12 }}>Change environment variables with <code>MODEL_MODE</code> (currently <strong>{ai.mode}</strong>), <code>CLOUD_URL</code>, <code>CLOUD_MODEL</code>, <code>CLOUD_API_KEY</code>, <code>LOCAL_URL</code>, <code>LOCAL_MODEL</code> and <code>LOCAL_API_KEY</code> in <code>.env</code>, then restart the app and workers. Set <code>MODEL_MODE=live</code> to stop using the built-in fake model.</p>
            <p className="hint">Usage since {ai.usage.firstAt ? when(ai.usage.firstAt) : "the first model call"}: <strong>{ai.usage.calls}</strong> calls. Open <a href="#usage">AI usage &amp; cost</a> for tokens and spend.</p>
          </section>

          <section className="card">
            <div className="card-head"><h3>Model prices</h3><small className="muted">USD per 1 million tokens</small></div>
            <p className="hint">Token counts are recorded automatically from every model call. Add the price from your provider so <a href="#usage">AI usage</a> can show the cost. A model with no price is shown at cost 0.</p>
            {models.length ? (
              <div className="price-list">
                {data.prices.map((p) => <PriceRow key={p.model} price={p} report={report} reload={reload} />)}
              </div>
            ) : <p className="report-empty">No model has been called yet.</p>}
            <form className="price-row new-price" onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const f = new FormData(form);
              api("/model-prices", { model: f.get("model"), input: f.get("input"), output: f.get("output"), currency: "USD" })
                .then(() => { form.reset(); reload(); }, report);
            }}>
              <label>Model<input name="model" list="model-names" maxLength={120} required placeholder="gpt-4o-mini" /></label>
              <datalist id="model-names">{models.map((m) => <option key={m} value={m} />)}</datalist>
              <label>Input $ / 1M<input name="input" type="number" step="0.0001" min="0" required /></label>
              <label>Output $ / 1M<input name="output" type="number" step="0.0001" min="0" required /></label>
              <button type="submit" className="primary">Add price</button>
            </form>
          </section>
        </>
      )}

      {tab === "social" && (
        <>
          <section className="card table">
            <div className="card-head">
              <h3>Social media channels</h3>
              <button className="primary" onClick={() => setDialog({})}>Add channel</button>
            </div>
            <p className="hint">Add more platforms whenever you need them. Point a channel at the platform API or your own gateway; the agent sends <code>{`{ text, channel }`}</code> with an optional bearer token. The channel key is the task recipient.</p>
            <div className="preset-row">
              {PRESETS.map((preset) => (
                <button key={preset.key} type="button" onClick={() => setDialog({ preset })}>+ {preset.label}</button>
              ))}
            </div>
            {data.channels.length ? (
              <div className="channel-list">
                {data.channels.map((c) => (
                  <div key={c.id} className={`channel ${c.active ? "" : "off"}`}>
                    <div>
                      <strong>{c.label}</strong>
                      <small className="agent-id">key: {c.key}</small>
                      <code className="channel-endpoint">{c.endpoint || "no endpoint yet"}</code>
                      <small>{c.tokenSet ? `Token saved ${c.tokenHint}` : "No token"}{c.active ? "" : " · switched off"}</small>
                      {tested[c.id] && <small className={tested[c.id].ok ? "ok-text" : "error"}>{tested[c.id].text}</small>}
                    </div>
                    <div className="row">
                      <button onClick={() => void test(c)}>Test</button>
                      <button onClick={() => setDialog({ channel: c })}>Edit</button>
                      <button onClick={() => window.confirm(`Delete the ${c.label} channel?`) &&
                        api(`/social-channels/${c.id}/delete`, {}).then(() => void reload(), report)}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="report-empty">No extra social channel yet. Add one above or use the built-in WhatsApp, Telegram and Threads connectors.</p>}
          </section>

          <section className="card">
            <div className="card-head"><h3>Built-in social connectors</h3><a href="#social">Open Social media hub →</a></div>
            <div className="columns settings-columns">
              <div className="provider-card">
                <div className="card-head"><h4>WhatsApp Cloud API</h4><Pill tone={integrations.whatsapp.configured ? "ok" : "idle"}>{integrations.whatsapp.configured ? "connected" : "recorded only"}</Pill></div>
                <div className="status-line"><span>Phone number ID</span><strong>{integrations.whatsapp.phoneNumberId ?? "not set"}</strong>
                  <small>{integrations.whatsapp.verifyTokenSet ? "verify token set" : "verify token missing"} · {integrations.whatsapp.appSecretSet ? "app secret set" : "app secret missing"}</small></div>
                <p className="hint">Webhook: <code>/api/webhooks/whatsapp</code>. Uses <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>, <code>WHATSAPP_VERIFY_TOKEN</code> and <code>WHATSAPP_APP_SECRET</code>.</p>
              </div>
              <div className="provider-card">
                <div className="card-head"><h4>Telegram &amp; Threads</h4><Pill tone={integrations.telegram.configured || integrations.threads.configured ? "ok" : "idle"}>
                  {integrations.telegram.configured || integrations.threads.configured ? "partly connected" : "recorded only"}</Pill></div>
                <div className="status-line"><span>Telegram bot</span><strong>{integrations.telegram.configured ? "connected" : "not set"}</strong>
                  <small>{integrations.telegram.botTokenSet ? "TELEGRAM_BOT_TOKEN set" : "set TELEGRAM_BOT_TOKEN"}</small></div>
                <div className="status-line"><span>Threads</span><strong>{integrations.threads.configured ? "connected" : "not set"}</strong>
                  <small>User: {integrations.threads.userId ?? "set THREADS_USER_ID"} · {integrations.threads.accessTokenSet ? "token set" : "token missing"}</small></div>
              </div>
            </div>
          </section>
        </>
      )}

      {tab === "integrations" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>Extension modules</h3>
              <button className="primary" onClick={() => setExtDialog({})}>Add module</button>
            </div>
            <p className="hint">Add webhook, API, CRM, storage or automation modules whenever you need them. Every module can receive JSON POST calls with an optional bearer token and signing secret, subscribe to office events, and carry its own JSON config. Presets are just a starting point — edit any field before saving.</p>
            <div className="preset-row">
              {EXTENSION_PRESETS.map((preset) => (
                <button key={preset.key} type="button" onClick={() => setExtDialog({ preset })}>+ {preset.label}</button>
              ))}
            </div>
            {extensions === undefined ? <p className="report-empty">Loading modules…</p> : extensions.length ? (
              <div className="channel-list">
                {extensions.map((m) => (
                  <div key={m.id} className={`channel extension ${m.active ? "" : "off"}`}>
                    <div>
                      <div className="row"><strong>{m.label}</strong><Pill tone={m.active ? "ok" : "idle"}>{m.active ? m.category : `${m.category} · off`}</Pill></div>
                      <small className="agent-id">key: {m.key}</small>
                      {m.description && <small>{m.description}</small>}
                      <code className="channel-endpoint">{m.endpoint || "no endpoint yet"}</code>
                      <small>{m.tokenSet ? `Token saved ${m.tokenHint}` : "No token"} · {m.secretSet ? `Secret saved ${m.secretHint}` : "No signing secret"}</small>
                      {!!m.events.length && (
                        <div className="event-row">
                          <span className="hint">Events:</span>
                          {m.events.map((event) => <span key={event} className="event-chip">{event}</span>)}
                        </div>
                      )}
                      {!!Object.keys(m.config).length && <code className="ext-config">{JSON.stringify(m.config)}</code>}
                      {extTested[m.id] && <small className={extTested[m.id].ok ? "ok-text" : "error"}>{extTested[m.id].text}</small>}
                    </div>
                    <div className="row">
                      <button onClick={() => void testExtension(m)}>Test</button>
                      <button onClick={() => api(`/extensions/${m.id}/toggle`, {}).then(() => void reloadExtensions(), report)}>{m.active ? "Disable" : "Enable"}</button>
                      <button onClick={() => setExtDialog({ module: m })}>Edit</button>
                      <button onClick={() => window.confirm(`Delete the ${m.label} module?`) &&
                        api(`/extensions/${m.id}/delete`, {}).then(() => void reloadExtensions(), report)}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="report-empty">No extension modules yet. Add one above or pick a preset — Slack, Zapier, MCP, Google Sheets and more.</p>}
          </section>

          <div className="columns settings-columns" style={{ marginTop: 16 }}>
            <section className="card">
              <div className="card-head"><h3>Built-in messaging connectors</h3></div>
              <div className="status-line"><span>WhatsApp Cloud API</span><strong>{integrations.whatsapp.configured ? "connected" : "recorded only"}</strong>
                <small>{integrations.whatsapp.phoneNumberId ?? "no phone number id"} · {integrations.whatsapp.verifyTokenSet ? "verify token set" : "verify token missing"} · {integrations.whatsapp.appSecretSet ? "app secret set" : "app secret missing"}</small></div>
              <div className="status-line"><span>Telegram bot</span><strong>{integrations.telegram.configured ? "connected" : "recorded only"}</strong>
                <small>{integrations.telegram.botTokenSet ? "bot token set" : "set TELEGRAM_BOT_TOKEN"}</small></div>
              <div className="status-line"><span>Threads</span><strong>{integrations.threads.configured ? "connected" : "recorded only"}</strong>
                <small>{integrations.threads.userId ?? "set THREADS_USER_ID"} · {integrations.threads.accessTokenSet ? "token set" : "token missing"}</small></div>
              <p className="hint">Tokens in <code>.env</code> are never shown here. Without credentials the action is recorded and waits for a person, so nothing is sent by accident.</p>
            </section>

            <section className="card">
              <div className="card-head"><h3>Mail &amp; webhook gateway</h3></div>
              <div className="status-line"><span>Mail provider</span><strong>{sentence(integrations.mail.provider)}</strong>
                <small>{integrations.mail.provider === "gmail" ? (integrations.mail.gmailReady ? "Google credentials ready" : "Google credentials incomplete") :
                  integrations.mail.provider === "outlook" ? (integrations.mail.outlookReady ? "Microsoft credentials ready" : "Microsoft credentials incomplete") : "drafts are recorded only"}</small></div>
              <div className="status-line"><span>Webhook</span><strong>{integrations.webhook.configured ? integrations.webhook.host : "not connected"}</strong>
                <small>{integrations.webhook.secretSet ? "signing secret set" : "set WEBHOOK_SECRET"}</small></div>
              <p className="hint">Everything else (CRM, accounting, calendar, sending) goes to <code>WEBHOOK_URL</code> with an HMAC signature and an idempotency key.</p>
              <p className="hint">Need more services without touching <code>.env</code>? Add an <strong>extension module</strong> above — each gets its own endpoint, token, secret, events and config in SQLite. Social platforms are managed in the <button type="button" className="link-btn" onClick={() => setTab("social")}>Social Media tab</button>.</p>
            </section>
          </div>
        </>
      )}

      {tab === "general" && (
        <div className="columns settings-columns">
          <section className="card">
            <div className="card-head"><h3>Office</h3><Pill tone="info">{data.app.environment}</Pill></div>
            <div className="status-line"><span>App origin</span><strong><code>{data.app.origin}</code></strong>
              <small>OAuth redirect URLs, QR links and webhooks are built from this address.</small></div>
            <div className="status-line"><span>Database</span><strong>{data.app.database}</strong>
              <small>SQLite file configured by <code>DATABASE_URL</code> in <code>.env</code>.</small></div>
            <div className="status-line"><span>Agent status</span><strong>{ai.usage.calls} model calls so far</strong>
              <small>Stop or resume all agents from the top bar. See <a href="#runtime">Runtime &amp; nodes</a> for workers.</small></div>
          </section>

          <section className="card">
            <div className="card-head"><h3>Sign-in</h3><Pill tone="info">Password + QR always on</Pill></div>
            <div className="status-flags">
              <Status ok label="Password" />
              <Status ok label="QR approval" />
              {signIn.oauth.map((p) => <Status key={p.id} ok label={p.label} />)}
            </div>
            {!!signIn.oauth.length ? (
              <ul className="callback-list">
                {signIn.oauth.map((p, i) => <li key={p.id}><strong>{p.label}</strong><code>{signIn.callbacks[i]}</code></li>)}
              </ul>
            ) : <p className="hint">Google, Microsoft and generic OIDC providers can be enabled with <code>GOOGLE_CLIENT_ID/SECRET</code>, <code>MS_CLIENT_ID/SECRET/TENANT_ID</code> or <code>OIDC_ISSUER/CLIENT_ID/CLIENT_SECRET</code>.</p>}
            <p className="hint">SSO auto-create is <strong>{signIn.autoCreate ? "on" : "off"}</strong>. Allowed email domains: {signIn.allowedDomains.length ? signIn.allowedDomains.join(", ") : "all"}.</p>
          </section>
        </div>
      )}

      {tab === "advanced" && (
        <>
          <section className="card">
            <div className="card-head"><h3>System shortcuts</h3></div>
            <div className="shortcut-grid">
              <a className="shortcut" href="#usage"><strong>AI usage &amp; cost</strong><small>Tokens, calls, cost by model and agent</small></a>
              <a className="shortcut" href="#runtime"><strong>Runtime &amp; nodes</strong><small>Worker nodes, queues and agent progress</small></a>
              <a className="shortcut" href="#approvals"><strong>Approvals</strong><small>Pending actions waiting for a person</small></a>
              <a className="shortcut" href="#problems"><strong>Problems</strong><small>Blocked or failed actions</small></a>
            </div>
          </section>

          <section className="card">
            <div className="card-head"><h3>Configuration reference</h3><small className="muted">Read from <code>.env</code> on server start</small></div>
            <p className="hint">Secrets are never shown in the browser. Change values in <code>.env</code>, then restart <code>npm start</code> and <code>npm run worker</code>. Run <code>npm run migrate</code> after upgrading.</p>
            <div className="table">
              <table>
                <thead><tr><th>Group</th><th>Variables</th><th>Purpose</th></tr></thead>
                <tbody>
                  <tr><td><strong>AI models</strong></td><td><code>MODEL_MODE</code>, <code>CLOUD_URL</code>, <code>CLOUD_MODEL</code>, <code>CLOUD_API_KEY</code>, <code>LOCAL_URL</code>, <code>LOCAL_MODEL</code>, <code>LOCAL_API_KEY</code></td><td>Cloud and local model providers. Set <code>MODEL_MODE=live</code> for real models.</td></tr>
                  <tr><td><strong>Social &amp; bots</strong></td><td><code>WHATSAPP_*</code>, <code>TELEGRAM_BOT_TOKEN</code>, <code>THREADS_ACCESS_TOKEN</code>, <code>THREADS_USER_ID</code></td><td>Built-in WhatsApp, Telegram and Threads connectors. Custom channels live in Settings → Social Media.</td></tr>
                  <tr><td><strong>Extensions</strong></td><td><code>WEBHOOK_URL</code>, <code>WEBHOOK_SECRET</code>, <code>MAIL_PROVIDER</code>, <code>GMAIL_*</code>, <code>OUTLOOK_*</code></td><td>Webhook gateway for CRM, accounting and sending; email drafts.</td></tr>
                  <tr><td><strong>Sign-in</strong></td><td><code>GOOGLE_CLIENT_ID/SECRET</code>, <code>MS_*</code>, <code>OIDC_*</code>, <code>SSO_AUTO_CREATE</code>, <code>OAUTH_ALLOWED_DOMAINS</code></td><td>OAuth/SSO providers. Password and QR always work.</td></tr>
                  <tr><td><strong>Workers</strong></td><td><code>WORKER_NAME</code>, <code>WORKER_DEPARTMENT</code>, <code>WORKER_FLOOR</code></td><td>Run dedicated worker nodes per department or a wildcard worker.</td></tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {dialog && <ChannelDialog channel={dialog.channel} preset={dialog.preset}
        onClose={() => setDialog(undefined)} done={() => { setDialog(undefined); void reload(); }} />}
      {aiDialog && <AIProviderDialog provider={aiDialog.provider} preset={aiDialog.preset} report={report}
        onClose={() => setAiDialog(undefined)} done={() => { setAiDialog(undefined); void reloadAiProviders(); }} />}
      {extDialog && <ExtensionDialog module={extDialog.module} preset={extDialog.preset}
        onClose={() => setExtDialog(undefined)} done={() => { setExtDialog(undefined); void reloadExtensions(); }} />}
    </>
  );
}
