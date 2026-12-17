import { useEffect, useState } from "react";
import { api, type Agent, type AIProvider, type HireTemplate, type Level, type Me, type SkillCollection } from "../api";
import type { Report } from "../App";
import { Empty, hue, KIND_HINTS, KIND_NAMES, kindName, Modal, Pill, sentence } from "../ui";
import { useList } from "../useList";

interface Draft {
  title: string; purpose: string; job: string; department: string; level: string;
  may: string[]; sensitive: boolean; active: boolean; manager: boolean;
  ai_provider: string; ai_model: string;
}
const fromAgent = (a: Agent): Draft => ({
  title: a.title, purpose: a.purpose ?? "", job: a.job, department: a.department, level: a.level,
  may: [...a.may], sensitive: a.sensitive, active: a.active, manager: a.manager,
  ai_provider: a.ai_provider ?? "", ai_model: a.ai_model ?? "",
});
const blank = (department: string): Draft => ({
  title: "", purpose: "", job: "", department, level: "*", may: [], sensitive: false, active: true, manager: false,
  ai_provider: "", ai_model: "",
});

type AgentTab = "profile" | "provider" | "skills";
const AGENT_TABS: { key: AgentTab; label: string; hint: string }[] = [
  { key: "profile", label: "Agent profile", hint: "Name, purpose, instructions and place" },
  { key: "provider", label: "AI provider", hint: "Which provider and model run this agent" },
  { key: "skills", label: "Skills & collections", hint: "What this agent may do" },
];

export function Agents({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [agents, load] = useList<Agent>("/agents", report);
  const [open, setOpen] = useState<string>(); // agent id, or "" for a new hire
  const [templates, setTemplates] = useState<HireTemplate[]>([]);
  const admin = me.role === "admin";

  useEffect(() => {
    if (admin) api<HireTemplate[]>("/agent-templates").then(setTemplates).catch(report);
  }, [admin, report]);

  if (!agents || !levels) return <p>Loading…</p>;

  const departments = new Map(levels.flatMap((l) => l.departments.map((d) => [d.key, d.name] as const)));
  const groups = [...new Set(agents.map((a) => a.department))].sort();
  const editing = agents.find((a) => a.id === open);

  return (
    <>
      <div className="heading">
        <p className="muted">Each hired agent gets a unique name, purpose, AI provider and reusable skill collection. A person still approves sensitive work.</p>
        {admin && <button className="primary" onClick={() => setOpen("")}>Hire agent</button>}
      </div>
      {!agents.length && <Empty title="No agents yet" />}
      {groups.map((key) => (
        <section key={key}>
          <h3><span className="tag" style={{ "--hue": hue(key) } as React.CSSProperties}>{departments.get(key) ?? sentence(key)}</span></h3>
          <ul className="agents">
            {agents.filter((a) => a.department === key).map((a) => (
              <li key={a.id} className={`card ${a.active ? "" : "off"}`}>
                <div className="who">
                  <strong>{a.title}</strong>{a.manager && <> <Pill tone="info">Manager</Pill></>}
                  <small className="agent-id">id: {a.id}</small>
                  {a.purpose && <p className="purpose">{a.purpose}</p>}
                  <p>{a.job}</p>
                  <p className="provider-line">
                    {a.ai_provider ? (
                      <>
                        <Pill tone={a.ai_provider_active === false ? "bad" : "info"}>{a.ai_provider_active === false ? "Provider off" : "AI provider"}</Pill>
                        <span>{a.ai_provider_label || a.ai_provider}{a.ai_model ? ` · ${a.ai_model}` : ""}</span>
                      </>
                    ) : (
                      <>
                        <Pill tone="idle">Office AI</Pill>
                        <span>Auto-route &amp; failover</span>
                      </>
                    )}
                  </p>
                  <small>{a.level === "*" ? "All locations" : levels.find((l) => l.code === a.level)?.name ?? a.level}
                    {a.sensitive && ", local model only"}</small>
                </div>
                <ul className="skills">
                  {a.may.map((kind) => {
                    const t = a.trust[kind] ?? { level: "trainee", streak: 0 };
                    return (
                      <li key={kind}>
                        <span>{kindName(kind)}</span>
                        <Pill tone={t.level === "senior" ? "ok" : t.level === "junior" ? "info" : "idle"}>{sentence(t.level)}</Pill>
                        <small>{t.streak} clean approvals</small>
                        {admin && <span className="row">
                          <button onClick={() => api(`/agents/promote`, { agent: a.id, kind }).then(load, report)}>Promote</button>
                          <button onClick={() => api(`/agents/demote`, { agent: a.id, kind }).then(load, report)}>Demote</button>
                        </span>}
                      </li>
                    );
                  })}
                </ul>
                <div className="side">
                  <Pill tone={a.active ? "ok" : "bad"}>{a.active ? "On" : "Switched off"}</Pill>
                  {admin && <button onClick={() => setOpen(a.id)}>Manage</button>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {open !== undefined && admin && (
        <AgentDialog key={open || "new"} agent={editing} templates={templates} departments={departments} levels={levels} report={report}
          onClose={() => setOpen(undefined)} done={() => { setOpen(undefined); void load(); }} />
      )}
    </>
  );
}

function AgentDialog({ agent, templates, departments, levels, report, onClose, done }: {
  agent?: Agent; templates: HireTemplate[]; departments: Map<string, string>; levels: Level[]; report: Report;
  onClose: () => void; done: () => void;
}) {
  const keys = [...departments.keys()];
  const [template, setTemplate] = useState("custom");
  const [draft, setDraft] = useState<Draft>(() => agent ? fromAgent(agent) : blank(keys[0] ?? "admin"));
  const [tab, setTab] = useState<AgentTab>("profile");
  const [providers, setProviders] = useState<AIProvider[] | null>(null);
  const [collections, setCollections] = useState<SkillCollection[]>([]);
  const [modelList, setModelList] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [providerNote, setProviderNote] = useState("");
  const [collectionName, setCollectionName] = useState("");
  const [collectionNote, setCollectionNote] = useState("");
  const [savingCollection, setSavingCollection] = useState(false);

  useEffect(() => {
    let alive = true;
    api<AIProvider[]>("/ai-providers")
      .then((list) => { if (alive) setProviders(list); })
      .catch(report);
    api<SkillCollection[]>("/skill-collections")
      .then((list) => { if (alive) setCollections(list); })
      .catch(report);
    return () => { alive = false; };
  }, [report]);

  const selectedProvider = providers?.find((p) => p.key === draft.ai_provider);
  const missingProvider = Boolean(draft.ai_provider && providers && !selectedProvider);
  const modelOptions = [...new Set([
    selectedProvider?.model,
    selectedProvider?.fallbackModel,
    ...modelList,
  ].filter(Boolean) as string[])];

  function applyTemplate(key: string) {
    setTemplate(key);
    const t = templates.find((item) => item.key === key);
    if (!t) {
      if (!agent) setDraft((d) => ({ ...blank(keys[0] ?? "admin"), ai_provider: d.ai_provider, ai_model: d.ai_model }));
      return;
    }
    setDraft((d) => ({
      title: t.title, purpose: t.purpose, job: t.job,
      department: departments.has(t.department) ? t.department : keys[0] ?? t.department,
      level: t.level, may: [...t.may], sensitive: Boolean(t.sensitive), active: true, manager: Boolean(t.manager),
      ai_provider: d.ai_provider, ai_model: d.ai_model,
    }));
  }
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const toggle = (kind: string) => setDraft((d) => ({
    ...d, may: d.may.includes(kind) ? d.may.filter((k) => k !== kind) : [...d.may, kind],
  }));

  function chooseProvider(key: string) {
    if (key === draft.ai_provider) return;
    const provider = providers?.find((p) => p.key === key);
    setDraft((d) => ({ ...d, ai_provider: key, ai_model: key ? provider?.model ?? "" : "" }));
    setModelList([]);
    setProviderNote("");
  }

  async function fetchProviderModels() {
    if (!selectedProvider) return;
    setFetchingModels(true);
    setProviderNote("");
    try {
      const res = await api<{ ok: boolean; models?: string[]; error?: string }>(`/ai-providers/${selectedProvider.id}/models`, {});
      if (res.ok) {
        const list = res.models ?? [];
        setModelList(list);
        setProviderNote(list.length ? `Fetched ${list.length} models from ${selectedProvider.label}.` : "No models returned; type the model name.");
      } else {
        setProviderNote(res.error ?? "Could not fetch models from this provider.");
      }
    } catch (error) {
      setProviderNote(error instanceof Error ? error.message : "Could not fetch models.");
    } finally {
      setFetchingModels(false);
    }
  }

  const hasCollection = (collection: SkillCollection) => collection.skills.every((skill) => draft.may.includes(skill));
  function applyCollection(collection: SkillCollection) {
    setDraft((d) => ({ ...d, may: [...new Set([...d.may, ...collection.skills])] }));
  }
  async function reloadCollections() {
    setCollections(await api<SkillCollection[]>("/skill-collections"));
  }
  async function saveCollection() {
    const label = collectionName.trim();
    if (!label) { setCollectionNote("Name the collection first."); return; }
    if (!draft.may.length) { setCollectionNote("Choose at least one skill first."); return; }
    setSavingCollection(true);
    setCollectionNote("");
    try {
      await api("/skill-collections", { label, skills: draft.may });
      await reloadCollections();
      setCollectionName("");
      setCollectionNote(`Saved “${label}” as a reusable skill collection.`);
    } catch (error) {
      setCollectionNote(error instanceof Error ? error.message : "Could not save the collection.");
    } finally {
      setSavingCollection(false);
    }
  }
  async function deleteCollection(collection: SkillCollection) {
    if (!confirm(`Delete the “${collection.label}” skill collection?`)) return;
    try {
      await api(`/skill-collections/${collection.id}/delete`, {});
      await reloadCollections();
      setCollectionNote(`Deleted “${collection.label}”.`);
    } catch (error) {
      setCollectionNote(error instanceof Error ? error.message : "Could not delete the collection.");
    }
  }

  async function submit() {
    if (!draft.title.trim()) throw new Error("give this agent a name");
    if (!draft.job.trim()) throw new Error("add the agent instructions");
    if (!draft.may.length) throw new Error("choose at least one skill this agent may do");
    await api(agent ? `/agents/${agent.id}` : "/agents", {
      title: draft.title.trim(), purpose: draft.purpose.trim(), job: draft.job.trim(),
      department: agent?.builtin ? agent.department : draft.department,
      level: agent?.builtin ? agent.level : draft.level,
      may: draft.may, sensitive: draft.sensitive, active: draft.active, manager: draft.manager,
      ai_provider: draft.ai_provider, ai_model: draft.ai_model.trim(),
    });
    done();
  }

  return (
    <Modal title={agent ? `Manage ${agent.title}` : "Hire an agent"} submit={agent ? "Save changes" : "Hire agent"}
      onClose={onClose} onSubmit={submit}>
      <div className="dialog-tabs" role="tablist" aria-label="Agent setup sections">
        {AGENT_TABS.map((item) => (
          <button key={item.key} type="button" role="tab" aria-selected={tab === item.key}
            className={`dialog-tab ${tab === item.key ? "on" : ""}`} onClick={() => setTab(item.key)}>
            <strong>{item.label}</strong><small>{item.hint}</small>
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <>
          {!agent && (
            <label>Ready-made role
              <select name="template" value={template} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="custom">Custom agent</option>
                {templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
              <small className="hint">Fills the profile and skills for you; you can adjust everything before hiring.</small>
            </label>
          )}
          <label>Name<input name="title" value={draft.title} onChange={(e) => set("title", e.target.value)} maxLength={60} required autoFocus placeholder="Telegram media relationship agent" /></label>
          <label>Purpose<input name="purpose" value={draft.purpose} onChange={(e) => set("purpose", e.target.value)} maxLength={300} placeholder="Own Telegram media relationships and send approved updates" /></label>
          <label>Instructions<textarea name="job" value={draft.job} onChange={(e) => set("job", e.target.value)} rows={3} maxLength={1000} required placeholder="What this agent watches, drafts and never does without approval." /></label>
          <div className="pair">
            <label>Department<select name="department" value={draft.department} disabled={agent?.builtin}
              onChange={(e) => set("department", e.target.value)}>
              {keys.map((key) => <option key={key} value={key}>{departments.get(key)}</option>)}</select></label>
            <label>Location<select name="level" value={draft.level} disabled={agent?.builtin}
              onChange={(e) => set("level", e.target.value)}>
              <option value="*">All locations</option>{levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
          </div>
          <label className="check"><input type="checkbox" name="sensitive" checked={draft.sensitive}
            onChange={(e) => set("sensitive", e.target.checked)} />Handles sensitive data (local model only)</label>
          <label className="check"><input type="checkbox" name="manager" checked={draft.manager}
            onChange={(e) => set("manager", e.target.checked)} />Department manager (plans projects and gives tasks to the other agents)</label>
          <label className="check"><input type="checkbox" name="active" checked={draft.active}
            onChange={(e) => set("active", e.target.checked)} />Switched on</label>
          <p className="hint">Next: choose the AI provider that runs this agent, then pick or save a skill collection.</p>
        </>
      )}

      {tab === "provider" && (
        <>
          {providers === null && <p className="hint">Loading AI provider connections…</p>}
          {providers && !providers.length && (
            <div className="hint-box">No AI provider connections yet. Add one in <strong>Settings → AI Providers</strong>; agents left on Office default use auto-routing and failover.</div>
          )}
          <label>AI provider
            <select name="ai_provider" value={draft.ai_provider} onChange={(e) => chooseProvider(e.target.value)}>
              <option value="">Office default (auto-route &amp; failover)</option>
              {missingProvider && <option value={draft.ai_provider}>{draft.ai_provider} (missing)</option>}
              {providers?.map((p) => (
                <option key={p.key} value={p.key}>{p.label}{p.isLocal ? " · Local" : ""}{p.active ? "" : " · switched off"}</option>
              ))}
            </select>
            <small className="hint">The selected provider connection runs this agent. Manage endpoints, API keys, auto-sync, routing and failover in Settings → AI Providers.</small>
          </label>
          {selectedProvider ? (
            <>
              <div className="provider-pick">
                <div className="card-head">
                  <strong>{selectedProvider.label}</strong>
                  <Pill tone={selectedProvider.active ? "ok" : "bad"}>{selectedProvider.active ? "Connected" : "Switched off"}</Pill>
                </div>
                <small>{selectedProvider.endpoint}</small>
                <div className="event-row">
                  {selectedProvider.isLocal && <span className="event-chip">Local model</span>}
                  {selectedProvider.autoRoute && <span className="event-chip">Auto-route</span>}
                  {selectedProvider.failover && <span className="event-chip">Failover</span>}
                  {selectedProvider.model && <span className="event-chip">Default: {selectedProvider.model}</span>}
                  {selectedProvider.fallbackModel && <span className="event-chip">Fallback: {selectedProvider.fallbackModel}</span>}
                </div>
              </div>
              <div className="row" style={{ alignItems: "flex-end", gap: 8 }}>
                <label style={{ flex: 1 }}>Model for this agent
                  <input name="ai_model" list="agent-model-options" value={draft.ai_model} maxLength={120}
                    onChange={(e) => set("ai_model", e.target.value)} placeholder={selectedProvider.model || "Provider default model"} />
                </label>
                <button type="button" onClick={() => void fetchProviderModels()} disabled={fetchingModels}>
                  {fetchingModels ? "Fetching…" : "Fetch models"}
                </button>
              </div>
              <datalist id="agent-model-options">{modelOptions.map((m) => <option key={m} value={m} />)}</datalist>
              <div className="row provider-shortcuts">
                {selectedProvider.model && <button type="button" className="chip-btn" onClick={() => set("ai_model", selectedProvider.model ?? "")}>Use {selectedProvider.model}</button>}
                {selectedProvider.fallbackModel && <button type="button" className="chip-btn" onClick={() => set("ai_model", selectedProvider.fallbackModel ?? "")}>Use fallback {selectedProvider.fallbackModel}</button>}
              </div>
              {providerNote && <p className="hint">{providerNote}</p>}
              <p className="hint">Leave the model on the provider default unless this agent needs a specific model. Usage, tokens and cost are tracked per provider and agent.</p>
            </>
          ) : missingProvider ? (
            <div className="hint-box">The saved provider <strong>{draft.ai_provider}</strong> no longer exists. Choose another provider or switch this agent to Office default.</div>
          ) : (
            <div className="hint-box">This agent uses the office default routing: the first available active provider, with automatic load balancing and failover.</div>
          )}
        </>
      )}

      {tab === "skills" && (
        <>
          <div className="skills-head">
            <div>
              <strong>Skill collections</strong>
              <small className="hint">Apply a collection to add its skills, or save your current selection as a new collection for future agents.</small>
            </div>
            <button type="button" onClick={() => set("may", [])}>Clear all</button>
          </div>
          <div className="collection-list">
            {collections.map((collection) => (
              <span key={collection.id} className={`collection-chip ${hasCollection(collection) ? "on" : ""}`}>
                <button type="button" className="collection-apply" title={collection.description || collection.label}
                  onClick={() => applyCollection(collection)}>
                  <strong>{collection.label}</strong>
                  <small>{collection.skills.length} skills{collection.builtin ? " · built-in" : ""}</small>
                </button>
                {!collection.builtin && (
                  <button type="button" className="collection-remove" aria-label={`Delete ${collection.label}`} title="Delete collection"
                    onClick={() => void deleteCollection(collection)}>×</button>
                )}
              </span>
            ))}
          </div>
          <div className="collection-save">
            <input value={collectionName} onChange={(e) => setCollectionName(e.target.value)} maxLength={80}
              placeholder="Save current skills as a collection, e.g. Launch desk" aria-label="New skill collection name" />
            <button type="button" onClick={() => void saveCollection()} disabled={savingCollection || !draft.may.length}>
              {savingCollection ? "Saving…" : "Save collection"}
            </button>
          </div>
          {collectionNote && <p className="hint">{collectionNote}</p>}
          <fieldset className="skill-picker">
            <legend>Skills this agent may use <small>{draft.may.length} of {Object.keys(KIND_NAMES).length} selected</small></legend>
            <div className="skill-grid">
              {Object.entries(KIND_NAMES).map(([kind, name]) => (
                <label key={kind} className={`skill-option ${draft.may.includes(kind) ? "on" : ""}`}>
                  <input type="checkbox" name="may" value={kind}
                    checked={draft.may.includes(kind)} onChange={() => toggle(kind)} />
                  <span><strong>{name}</strong><small>{KIND_HINTS[kind] ?? ""}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="hint">Money and delete work always needs a person to approve it.{agent && " Changing the instructions resets this agent's trust."}</p>
        </>
      )}
    </Modal>
  );
}
