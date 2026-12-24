import { useState, useRef, useEffect, useCallback } from "react";
import { api, type AdminChannel, type AIProvider, type BrandingData, type ExtensionContentResponse, type ExtensionModule, type ModelPrice, type OfficeUser, type SettingsData } from "../api";
import type { Report } from "../App";
import { AI_PROVIDER_PRESETS, type AIProviderPreset } from "../aiProviderPresets";
import { EXTENSION_PRESETS, type ExtensionPreset } from "../extensionPresets";
import { SOCIAL_PRESETS as PRESETS } from "../socialPresets";
import { Modal, Pill, sentence, when } from "../ui";
import { WhatsAppQRLogin } from "./WhatsAppQR";
import { TelegramQRLogin } from "./TelegramQR";
import { DiscordQRLogin } from "./DiscordQR";
import { ThreadsQRLogin } from "./ThreadsQR";
import { XQRLogin } from "./XQR";
import { LinkedInQRLogin } from "./LinkedInQR";
import { ExtensionConnect } from "./ExtensionConnect";
import { useData, useList } from "../useList";

type SettingsTab = "ai" | "social" | "integrations" | "users" | "general" | "advanced";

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

function UserDialog({ user, onClose, done }: {
  user?: OfficeUser; onClose: () => void; done: () => void;
}) {
  const [busy, setBusy] = useState(false);
  async function submit(f: FormData) {
    setBusy(true);
    try {
      await api(user ? `/users/${user.id}` : "/users", {
        email: f.get("email"),
        role: f.get("role"),
        department: f.get("department"),
        floor: f.get("floor"),
        active: f.has("active"),
        ...(f.get("password") ? { password: f.get("password") } : {}),
      });
      done();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!user || !confirm(`Delete user ${user.email}?`)) return;
    setBusy(true);
    try {
      await api(`/users/${user.id}/delete`, {});
      done();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={user ? `Manage user ${user.email}` : "Add new user"} submit={user ? "Save changes" : "Create user"}
      onClose={onClose} onSubmit={submit}>
      {user && (
        <div style={{ marginBottom: "12px", display: "flex", justifyContent: "flex-end" }}>
          <button type="button" onClick={remove} style={{ background: "#fee2e2", color: "#991b1b", border: "1px solid #fca5a5" }}>Delete user</button>
        </div>
      )}
      <label>Email<input name="email" type="email" defaultValue={user?.email ?? ""} required disabled={Boolean(user)} placeholder="user@example.com" /></label>
      <label>Password{user && <small className="hint">Leave blank to keep current password</small>}
        <input name="password" type="password" minLength={8} required={!user} placeholder={user ? "New password (optional)" : "Secure password"} /></label>
      <label>Role
        <select name="role" defaultValue={user?.role ?? "staff"}>
          <option value="admin">Admin (Full office access)</option>
          <option value="approver">Approver (Department approvals &amp; tasks)</option>
          <option value="staff">Staff (Limited scope &amp; tasks)</option>
        </select>
      </label>
      <label>Department key<input name="department" defaultValue={user?.department ?? "finance"} required placeholder="finance, sales, etc. or * for all" /></label>
      <label>Floor / location level<input name="floor" defaultValue={user?.floor ?? "*"} required placeholder="* for all locations, or floor code" /></label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={user ? user.active : true} />Active account</label>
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ConfigValues({ config }: { config: Record<string, unknown> }) {
  const entries = Object.entries(config);
  if (!entries.length) return <p className="hint">No custom configuration.</p>;
  return (
    <div className="ext-config-grid">
      {entries.map(([key, value]) => (
        <div key={key} className="ext-config-item">
          <span className="ext-config-key">{key}</span>
          {value !== null && typeof value === "object" ? (
            <pre className="ext-config-pre">{JSON.stringify(value, null, 2)}</pre>
          ) : (
            <span className="ext-config-val">{typeof value === "boolean" ? (value ? "true" : "false") : String(value ?? "—")}</span>
          )}
        </div>
      ))}
    </div>
  );
}

function ExtensionContentDialog({ module, onClose, onChanged }: {
  module: ExtensionModule; onClose: () => void; onChanged: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [content, setContent] = useState<ExtensionContentResponse>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string }>();
  const [tab, setTab] = useState<"overview" | "config" | "package">("overview");

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api<ExtensionContentResponse>(`/extensions/${module.id}/content`)
      .then((res) => { setContent(res); setLoading(false); })
      .catch((e) => { setError((e as Error).message); setLoading(false); });
  }, [module.id]);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    load();
  }, [load]);

  const ext = content?.extension ?? module;

  async function toggleActive() {
    setBusy(true);
    setError("");
    try {
      await api(`/extensions/${module.id}/toggle`, {});
      load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function uninstall() {
    if (!window.confirm(`Uninstall the ${ext.label} module?`)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/extensions/${module.id}/uninstall`, {});
      onChanged();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function testModule() {
    setBusy(true);
    setTestResult(undefined);
    try {
      const answer = await api<{ ok: boolean; note?: string; error?: string }>(`/extensions/${module.id}/test`, {});
      setTestResult({ ok: answer.ok, text: answer.ok ? answer.note ?? "The endpoint answered." : answer.error ?? answer.note ?? "The endpoint did not answer." });
    } catch (e) {
      setTestResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const pkg = content?.package;

  return (
    <dialog ref={ref} onClose={onClose} className="ext-view-dialog" aria-label={`${ext.label} details`}>
      <div className="ext-view-head">
        <div>
          <div className="row">
            <h2 style={{ margin: 0 }}>{ext.label}</h2>
            <Pill tone={ext.active ? "ok" : "idle"}>{ext.active ? "Active" : "Inactive"}</Pill>
            <Pill tone="info">{ext.category}</Pill>
          </div>
          <small className="agent-id">key: {ext.key}</small>
        </div>
        <button type="button" onClick={onClose} aria-label="Close">Close</button>
      </div>

      {ext.description && <p className="hint" style={{ marginTop: 8 }}>{ext.description}</p>}

      <div className="dialog-tabs" role="tablist" aria-label="Extension content sections">
        {([["overview", "Overview"], ["config", "Configuration"], ["package", "Package & Content"]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key}
            className={`dialog-tab ${tab === key ? "on" : ""}`} onClick={() => setTab(key)}>
            <strong>{label}</strong>
            <small>{key === "overview" ? "Connection, events & status" : key === "config" ? "Custom settings" : "Files, docs & view"}</small>
          </button>
        ))}
      </div>

      {error && <p role="alert" className="error">{error}</p>}
      {loading && <p className="hint">Loading extension content…</p>}

      {!loading && tab === "overview" && (
        <div className="ext-view-body">
          <div className="ext-view-grid">
            <div className="ext-view-field">
              <span className="ext-view-label">Endpoint</span>
              <code className="ext-view-value">{ext.endpoint || "No endpoint configured"}</code>
            </div>
            <div className="ext-view-field">
              <span className="ext-view-label">Bearer token</span>
              <span className="ext-view-value">{ext.tokenSet ? `Saved ${ext.tokenHint}` : "Not set"}</span>
            </div>
            <div className="ext-view-field">
              <span className="ext-view-label">Signing secret</span>
              <span className="ext-view-value">{ext.secretSet ? `Saved ${ext.secretHint}` : "Not set"}</span>
            </div>
            <div className="ext-view-field">
              <span className="ext-view-label">Updated</span>
              <span className="ext-view-value">{when(ext.updatedAt)}</span>
            </div>
          </div>

          <div className="ext-view-section">
            <h4>Subscribed events</h4>
            {ext.events.length ? (
              <div className="event-row">
                {ext.events.map((event) => <span key={event} className="event-chip">{event}</span>)}
              </div>
            ) : <span className="hint">No events subscribed.</span>}
          </div>

          {testResult && (
            <p className={testResult.ok ? "ok-text" : "error"}>{testResult.text}</p>
          )}

          <div className="dialog-actions" style={{ marginTop: 18 }}>
            <button type="button" disabled={busy} onClick={() => void testModule()}>Test</button>
            <button type="button" disabled={busy} onClick={() => void toggleActive()}>{ext.active ? "Deactivate" : "Activate"}</button>
            <button type="button" disabled={busy} onClick={() => void uninstall()}>Uninstall</button>
          </div>
        </div>
      )}

      {!loading && tab === "config" && (
        <div className="ext-view-body">
          <ConfigValues config={ext.config} />
        </div>
      )}

      {!loading && tab === "package" && (
        <div className="ext-view-body">
          {pkg?.installed ? (
            <>
              {pkg.meta && (
                <div className="ext-view-grid">
                  {typeof pkg.meta.archiveName === "string" && (
                    <div className="ext-view-field">
                      <span className="ext-view-label">Installed archive</span>
                      <span className="ext-view-value">{pkg.meta.archiveName}</span>
                    </div>
                  )}
                  {typeof pkg.meta.installedAt === "string" && (
                    <div className="ext-view-field">
                      <span className="ext-view-label">Installed at</span>
                      <span className="ext-view-value">{when(pkg.meta.installedAt)}</span>
                    </div>
                  )}
                </div>
              )}

              {pkg.files.length > 0 && (
                <div className="ext-view-section">
                  <h4>Package files ({pkg.files.length})</h4>
                  <div className="table ext-file-table">
                    <table>
                      <thead><tr><th>File</th><th>Size</th><th>Modified</th></tr></thead>
                      <tbody>
                        {pkg.files.map((file) => (
                          <tr key={file.name}>
                            <td><code>{file.name}</code></td>
                            <td>{formatBytes(file.size)}</td>
                            <td>{when(file.modifiedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {pkg.manifest && (
                <div className="ext-view-section">
                  <h4>Manifest</h4>
                  <pre className="ext-manifest-pre">{JSON.stringify(pkg.manifest, null, 2)}</pre>
                </div>
              )}

              {(pkg.readme || pkg.markdown) && (
                <div className="ext-view-section">
                  <h4>Documentation{pkg.readme ? ` · ${pkg.readme.name}` : ""}</h4>
                  <pre className="ext-readme-pre">{pkg.readme?.content ?? pkg.markdown}</pre>
                </div>
              )}

              {(pkg.html || pkg.content) && (
                <div className="ext-view-section">
                  <h4>Extension view{pkg.html ? ` · ${pkg.html.name}` : ""}</h4>
                  <iframe
                    className="ext-view-frame"
                    title={`${ext.label} content view`}
                    sandbox="allow-scripts"
                    srcDoc={pkg.html?.content ?? pkg.content ?? ""}
                  />
                </div>
              )}
            </>
          ) : (
            <p className="hint">No package files installed for this module. Use <strong>Install .zip</strong> to add files, documentation or a custom content view.</p>
          )}
        </div>
      )}
    </dialog>
  );
}

const TABS: { key: SettingsTab; label: string; sub: string }[] = [
  { key: "ai", label: "AI Providers", sub: "Models & routing" },
  { key: "social", label: "Social Media", sub: "Channels & platforms" },
  { key: "integrations", label: "Extensions", sub: "Modules, mail & webhooks" },
  { key: "users", label: "Users & Roles", sub: "Office staff & access" },
  { key: "general", label: "General", sub: "Office & sign-in" },
  { key: "advanced", label: "Advanced", sub: "System & limits" },
];

const SETTINGS_TABS: SettingsTab[] = ["ai", "social", "integrations", "users", "general", "advanced"];

function initialSettingsTab(): SettingsTab {
  const hashParts = location.hash.replace(/^#/, "").split("/");
  const fromHash = hashParts[0] === "settings" ? hashParts[1] : undefined;
  const fromQuery = new URLSearchParams(location.search).get("tab");
  const raw = (fromQuery ?? fromHash ?? "").toLowerCase();
  if (raw === "extensions" || raw === "extension" || raw === "modules") return "integrations";
  if (raw === "providers" || raw === "ai-providers") return "ai";
  if (raw === "users" || raw === "staff") return "users";
  const match = SETTINGS_TABS.find((t) => t === raw);
  return match ?? "ai";
}

export function Settings({ report }: { report: Report }) {
  const [tab, setTabState] = useState<SettingsTab>(initialSettingsTab);
  const setTab = (next: SettingsTab) => {
    setTabState(next);
    const base = location.hash.replace(/^#/, "").split("/")[0] || "settings";
    history.replaceState(null, "", `#${base}/${next}`);
  };
  const [data, reload] = useData<SettingsData>("/settings", report);
  const [branding, reloadBranding] = useData<BrandingData>("/branding", report);
  const [dialog, setDialog] = useState<{ channel?: AdminChannel; preset?: (typeof PRESETS)[number] }>();
  const [userDialog, setUserDialog] = useState<{ user?: OfficeUser }>();
  const [tested, setTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [aiProviders, reloadAiProviders] = useList<AIProvider>("/ai-providers", report);
  const [aiDialog, setAiDialog] = useState<{ provider?: AIProvider; preset?: AIProviderPreset }>();
  const [aiTested, setAiTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [extensions, reloadExtensions] = useList<ExtensionModule>("/extensions", report);
  const [extDialog, setExtDialog] = useState<{ module?: ExtensionModule; preset?: ExtensionPreset }>();
  const [extTested, setExtTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [extView, setExtView] = useState<ExtensionModule>();
  const [extQuery, setExtQuery] = useState("");
  const [extFilter, setExtFilter] = useState<"all" | "active" | "inactive">("all");
  const [extNotice, setExtNotice] = useState("");
  const [extUploading, setExtUploading] = useState(false);
  const [extBusy, setExtBusy] = useState<number | null>(null);
  const [qrExtension, setQrExtension] = useState<ExtensionModule | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  async function handleZipUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    setExtUploading(true);
    setExtNotice("");
    try {
      const res = await fetch("/api/extensions/install-zip", {
        method: "POST",
        headers: { "x-office": "1" },
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Failed to install zip extension");
      setExtNotice(`Installed "${data.key || file.name}" from ${file.name}.`);
      void reloadExtensions();
    } catch (err) {
      report(err);
    } finally {
      setExtUploading(false);
      if (zipInputRef.current) zipInputRef.current.value = "";
    }
  }

  async function toggleExtensionActive(module: ExtensionModule) {
    setExtBusy(module.id);
    setExtNotice("");
    try {
      const res = await api<{ active: boolean }>(`/extensions/${module.id}/active`, { active: !module.active });
      setExtNotice(`${module.label} is now ${res.active ? "active" : "inactive"}.`);
      void reloadExtensions();
    } catch (error) {
      report(error);
    } finally {
      setExtBusy(null);
    }
  }

  async function uninstallExtension(module: ExtensionModule) {
    if (!window.confirm(`Uninstall the ${module.label} module?`)) return;
    setExtBusy(module.id);
    setExtNotice("");
    try {
      await api(`/extensions/${module.id}/uninstall`, {});
      setExtNotice(`Uninstalled ${module.label}.`);
      void reloadExtensions();
    } catch (error) {
      report(error);
    } finally {
      setExtBusy(null);
    }
  }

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

  const ai = data.ai;
  const signIn = data.signIn;
  const integrations = data.integrations;
  const models = data.prices.map((p) => p.model);

  const filteredExtensions = (extensions ?? []).filter((m) => {
    const q = extQuery.trim().toLowerCase();
    const matchQuery = !q || m.key.toLowerCase().includes(q) || m.label.toLowerCase().includes(q) || m.category.toLowerCase().includes(q) || m.description.toLowerCase().includes(q) || m.events.some((e) => e.toLowerCase().includes(q));
    const matchStatus = extFilter === "all" || (extFilter === "active" ? m.active : !m.active);
    return matchQuery && matchStatus;
  });

  const activeExtensions = (extensions ?? []).filter((m) => m.active).length;
  const inactiveExtensions = (extensions ?? []).filter((m) => !m.active).length;

  return (
    <>
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={`settings-tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
            <strong>{t.label}</strong>
            <small>{t.sub}</small>
          </button>
        ))}
      </div>

      {tab === "ai" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>Configured AI providers</h3>
              <button className="primary" onClick={() => setAiDialog({})}>Add provider</button>
            </div>
            <p className="hint">Connect OpenAI, Anthropic LiteLLM, OpenRouter, Ollama or LM Studio. You can set a primary model, fallback model, and enable automatic load balancing or failover.</p>
            <div className="preset-row">
              {AI_PROVIDER_PRESETS.map((preset) => (
                <button key={preset.key} type="button" onClick={() => setAiDialog({ preset })}>+ {preset.label}</button>
              ))}
            </div>
            {aiProviders && aiProviders.length > 0 ? (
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
              <h3>Live AI configuration (.env)</h3>
              <Pill tone="ok">Live mode</Pill>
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
            <p className="hint" style={{ marginTop: 12 }}>Change environment variables with <code>CLOUD_URL</code>, <code>CLOUD_MODEL</code>, <code>CLOUD_API_KEY</code>, <code>LOCAL_URL</code>, <code>LOCAL_MODEL</code> and <code>LOCAL_API_KEY</code> in <code>.env</code>, then restart the app and workers.</p>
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
            <div className="card-head"><h3>Built-in messaging &amp; social connectors</h3><a href="#social">Open Social media hub →</a></div>
            <p className="hint">WhatsApp, Telegram, Discord, Threads, X and LinkedIn are managed in the Social media hub and their extension switches live in <button type="button" className="link-btn" onClick={() => setTab("integrations")}>Integrations &amp; Extensions</button>. This tab only holds custom outbound channels.</p>
          </section>
        </>
      )}

      {tab === "integrations" && (
        <div className="integrations-layout">
          <section className="card integrations-extensions">
            <div className="card-head">
              <div>
                <h3 style={{ margin: 0 }}>Extensions</h3>
                <small className="muted">
                  {extensions === undefined ? "Loading…" : `${extensions.length} installed · ${activeExtensions} active · ${inactiveExtensions} inactive`}
                </small>
              </div>
              <div className="row">
                <input type="file" ref={zipInputRef} accept=".zip" style={{ display: "none" }} onChange={handleZipUpload} />
                <button disabled={extUploading} onClick={() => zipInputRef.current?.click()}>
                  {extUploading ? "Installing…" : "Install .zip"}
                </button>
                <button className="primary" onClick={() => setExtDialog({})}>Add extension</button>
              </div>
            </div>

            <div className="ext-toolbar">
              <input
                type="search"
                className="ext-search"
                placeholder="Search extensions by name, key, event or category…"
                value={extQuery}
                onChange={(e) => setExtQuery(e.target.value)}
                aria-label="Search extensions"
              />
              <div className="ext-filter-group" role="group" aria-label="Filter by status">
                {(["all", "active", "inactive"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={extFilter === f ? "primary" : ""}
                    onClick={() => setExtFilter(f)}
                  >
                    {f === "all" ? `All (${extensions?.length ?? 0})` : f === "active" ? `Active (${activeExtensions})` : `Inactive (${inactiveExtensions})`}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => void reloadExtensions()}>Refresh</button>
            </div>

            {extNotice && <p className="ext-notice" role="status">{extNotice}</p>}

            <details className="ext-presets-details">
              <summary>Start from a preset ({EXTENSION_PRESETS.length})</summary>
              <div className="preset-row">
                {EXTENSION_PRESETS.map((preset) => (
                  <button key={preset.key} type="button" onClick={() => setExtDialog({ preset })}>+ {preset.label}</button>
                ))}
              </div>
            </details>

            {extensions === undefined ? <p className="report-empty">Loading extensions…</p> : extensions.length === 0 ? (
              <div className="ext-empty">
                <p><strong>No extensions installed yet.</strong></p>
                <p className="hint">Install an extension <code>.zip</code> package or add a module manually. You can activate, deactivate, view, edit or uninstall extensions here anytime.</p>
                <div className="row">
                  <button disabled={extUploading} onClick={() => zipInputRef.current?.click()}>Install .zip</button>
                  <button className="primary" onClick={() => setExtDialog({})}>Add extension</button>
                </div>
              </div>
            ) : filteredExtensions.length === 0 ? (
              <p className="report-empty">No extensions match your search or filter. <button type="button" className="link-btn" onClick={() => { setExtQuery(""); setExtFilter("all"); }}>Clear filters</button></p>
            ) : (
              <div className="ext-manage-list">
                {filteredExtensions.map((m) => (
                  <div key={m.id} className={`ext-manage-row ${m.active ? "" : "off"}`}>
                    <div className="ext-manage-main">
                      <label className="ext-switch" title={m.active ? "Deactivate extension" : "Activate extension"}>
                        <input
                          type="checkbox"
                          checked={m.active}
                          disabled={extBusy === m.id}
                          onChange={() => void toggleExtensionActive(m)}
                          aria-label={`${m.active ? "Deactivate" : "Activate"} ${m.label}`}
                        />
                        <span className="ext-switch-track" />
                      </label>
                      <div className="ext-manage-info">
                        <div className="row">
                          <button type="button" className="link-btn" onClick={() => setExtView(m)}><strong>{m.label}</strong></button>
                          <Pill tone={m.active ? "ok" : "idle"}>{m.active ? "Active" : "Inactive"}</Pill>
                          <span className="ext-key-chip">{m.key}</span>
                          <span className="hint">{m.category}</span>
                        </div>
                        {m.description && <small>{m.description}</small>}
                      </div>
                    </div>
                    <div className="ext-manage-meta">
                      <code className="channel-endpoint">{m.endpoint || "No endpoint configured"}</code>
                      <small>
                        {m.tokenSet ? "Token saved" : "No token"} · {m.secretSet ? "Secret saved" : "No secret"}
                        {Object.keys(m.config).length ? ` · ${Object.keys(m.config).length} config` : ""}
                      </small>
                      {!!m.events.length && (
                        <div className="event-row">
                          {m.events.slice(0, 4).map((event) => <span key={event} className="event-chip">{event}</span>)}
                          {m.events.length > 4 && <span className="event-chip">+{m.events.length - 4}</span>}
                        </div>
                      )}
                      {extTested[m.id] && <small className={extTested[m.id].ok ? "ok-text" : "error"}>{extTested[m.id].text}</small>}
                    </div>
                    <div className="ext-manage-actions row">
                      {(m.category === "social" || m.category === "messaging" ||
                        ["whatsapp", "telegram", "discord", "threads", "x", "linkedin", "facebook", "instagram", "tiktok", "slack", "teams"].includes(m.key)) && (
                        <button onClick={() => setQrExtension(m)}>QR login</button>
                      )}
                      <button onClick={() => setExtView(m)}>View</button>
                      <button onClick={() => void testExtension(m)}>Test</button>
                      <button onClick={() => setExtDialog({ module: m })}>Edit</button>
                      <button disabled={extBusy === m.id} onClick={() => void uninstallExtension(m)}>Uninstall</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="integrations-sidebar">
            {qrExtension ? (
              <div>
                <div className="row" style={{ justifyContent: "flex-end", marginBottom: 6 }}>
                  <button type="button" onClick={() => setQrExtension(null)}>Close {qrExtension.label} connection</button>
                </div>
                {qrExtension.key === "whatsapp" && <WhatsAppQRLogin report={report} />}
                {qrExtension.key === "telegram" && (
                  <ExtensionConnect extKey="telegram" label="Telegram" report={report} fallback={<TelegramQRLogin report={report} />} />
                )}
                {qrExtension.key === "discord" && (
                  <ExtensionConnect extKey="discord" label="Discord" report={report} fallback={<DiscordQRLogin report={report} />} />
                )}
                {qrExtension.key === "threads" && (
                  <ExtensionConnect extKey="threads" label="Threads" report={report} fallback={<ThreadsQRLogin report={report} />} />
                )}
                {qrExtension.key === "x" && (
                  <ExtensionConnect extKey="x" label="X / Twitter" report={report} fallback={<XQRLogin report={report} />} />
                )}
                {qrExtension.key === "linkedin" && (
                  <ExtensionConnect extKey="linkedin" label="LinkedIn" report={report} fallback={<LinkedInQRLogin report={report} />} />
                )}
                {!["whatsapp", "telegram", "discord", "threads", "x", "linkedin"].includes(qrExtension.key) && (
                  <ExtensionConnect extKey={qrExtension.key} label={qrExtension.label} report={report} />
                )}
              </div>
            ) : (
              <section className="card">
                <div className="card-head"><h3>Device / web-app connections</h3></div>
                <p className="hint">
                  Social and messaging extensions use a dedicated background Node service (<code>extensionService</code>).
                  Use the <strong>QR login</strong> button on an extension row above to link the real web app with a QR code;
                  bot tokens, OAuth apps and webhooks remain available as the API fallback when web QR is not possible.
                  Toggling an extension off stops its integration across the app.
                </p>
              </section>
            )}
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
        </div>
      )}

      {tab === "users" && (
        <section className="card table" style={{ padding: "16px" }}>
          <div className="card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
            <div>
              <h3>Office Users &amp; Roles</h3>
              <p className="hint" style={{ margin: 0 }}>Add new staff, change roles (Admin, Approver, Staff), assign departments, or deactivate accounts.</p>
            </div>
            <button className="primary" onClick={() => setUserDialog({})}>Add user</button>
          </div>
          <table>
            <thead>
              <tr><th>Email</th><th>Role</th><th>Department</th><th>Location Level</th><th>Status</th><th><span className="sr">Actions</span></th></tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.email}</strong></td>
                  <td><Pill tone={u.role === "admin" ? "ok" : u.role === "approver" ? "info" : "idle"}>{sentence(u.role)}</Pill></td>
                  <td><code>{u.department}</code></td>
                  <td><code>{u.floor}</code></td>
                  <td><Pill tone={u.active ? "ok" : "bad"}>{u.active ? "Active" : "Disabled"}</Pill></td>
                  <td className="end"><button onClick={() => setUserDialog({ user: u })}>Manage</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === "general" && (
        <>
        <section className="card" style={{ marginBottom: 16 }}>
          <div className="card-head"><h3>Office branding</h3><Pill tone="info">Customizable</Pill></div>
          <p className="hint">Set the name and icon shown in the left navigation and sign-in screen. Use a public image URL for the icon.</p>
          <form className="branding-form" onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const f = new FormData(form);
            api("/branding", { officeName: f.get("officeName"), officeIcon: f.get("officeIcon") })
              .then(() => { void reloadBranding(); }, report);
          }}>
            <label>Office name<input name="officeName" defaultValue={branding?.officeName ?? ""} maxLength={80} placeholder="AI Office" /></label>
            <label>Custom icon URL<input name="officeIcon" type="url" defaultValue={branding?.officeIcon ?? ""} placeholder="https://example.com/office-icon.png" /></label>
            <button className="primary" type="submit">Save branding</button>
          </form>
        </section>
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
        </>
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
                  <tr><td><strong>Social &amp; bots</strong></td><td><code>WHATSAPP_*</code>, <code>TELEGRAM_BOT_TOKEN</code>, <code>DISCORD_BOT_TOKEN</code>, <code>THREADS_ACCESS_TOKEN</code>, <code>THREADS_USER_ID</code></td><td>Built-in WhatsApp, Telegram, Discord and Threads connectors. Custom channels live in Settings → Social Media.</td></tr>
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
      {userDialog && <UserDialog user={userDialog.user} onClose={() => setUserDialog(undefined)} done={() => { setUserDialog(undefined); void reload(); }} />}
      {aiDialog && <AIProviderDialog provider={aiDialog.provider} preset={aiDialog.preset} report={report}
        onClose={() => setAiDialog(undefined)} done={() => { setAiDialog(undefined); void reloadAiProviders(); }} />}
      {extDialog && <ExtensionDialog module={extDialog.module} preset={extDialog.preset}
        onClose={() => setExtDialog(undefined)} done={() => { setExtDialog(undefined); void reloadExtensions(); }} />}
      {extView && <ExtensionContentDialog module={extView}
        onClose={() => setExtView(undefined)} onChanged={() => void reloadExtensions()} />}
    </>
  );
}
