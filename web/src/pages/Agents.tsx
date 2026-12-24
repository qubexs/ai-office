import React, { useEffect, useState, type FormEvent } from "react";
import { api, type Agent, type AIProvider, type HireTemplate, type Level, type Me, type SkillCollection } from "../api";
import type { Report } from "../App";
import { Empty, hue, KIND_HINTS, KIND_NAMES, kindName, Modal, Pill, sentence } from "../ui";
import { useList } from "../useList";

interface Draft {
  title: string; purpose: string; job: string; department: string; level: string;
  may: string[]; sensitive: boolean; active: boolean; manager: boolean;
  ai_provider: string; ai_model: string; avatar_glb: string;
}
const fromAgent = (a: Agent): Draft => ({
  title: a.title, purpose: a.purpose ?? "", job: a.job, department: a.department, level: a.level,
  may: [...a.may], sensitive: a.sensitive, active: a.active, manager: a.manager,
  ai_provider: a.ai_provider ?? "", ai_model: a.ai_model ?? "", avatar_glb: a.avatar_glb ?? "",
});
const blank = (department: string): Draft => ({
  title: "", purpose: "", job: "", department, level: "*", may: [], sensitive: false, active: true, manager: false,
  ai_provider: "", ai_model: "", avatar_glb: "/glb/smartgirl.glb",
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
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const admin = me.role === "admin";

  useEffect(() => {
    if (admin) api<HireTemplate[]>("/agent-templates").then(setTemplates).catch(report);
  }, [admin, report]);

  if (!agents || !levels) return <p>Loading…</p>;

  const departments = new Map(levels.flatMap((l) => l.departments.map((d) => [d.key, d.name] as const)));
  const editing = agents.find((a) => a.id === open);

  const filteredAgents = agents.filter((a) => {
    const q = search.trim().toLowerCase();
    const matchSearch = !q || a.title.toLowerCase().includes(q) || a.job.toLowerCase().includes(q) || (a.purpose ?? "").toLowerCase().includes(q) || a.id.toLowerCase().includes(q);
    const matchDept = deptFilter === "all" || a.department === deptFilter;
    const matchStatus = statusFilter === "all" || (statusFilter === "active" ? a.active : !a.active);
    return matchSearch && matchDept && matchStatus;
  });

  const totalPages = Math.max(1, Math.ceil(filteredAgents.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const pagedAgents = filteredAgents.slice(startIndex, startIndex + pageSize);

  const groups = [...new Set(pagedAgents.map((a) => a.department))].sort();

  return (
    <>
      <div className="heading" style={{ flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
        <p className="muted" style={{ margin: 0, flex: "1 1 300px" }}>Each hired agent gets a unique name, purpose, AI provider and reusable skill collection. A person still approves sensitive work.</p>
        {admin && <button className="primary" onClick={() => setOpen("")}>Hire agent</button>}
      </div>

      <section className="card" style={{ padding: "16px", marginBottom: "20px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: "10px", flexWrap: "wrap" }}>
          <input type="text" placeholder="Search by agent name, role or instructions…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          <select value={deptFilter} onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }}>
            <option value="all">All Departments</option>
            {[...departments.entries()].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
            <option value="all">All Statuses</option>
            <option value="active">Active On</option>
            <option value="off">Switched Off</option>
          </select>
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>
      </section>

      {!pagedAgents.length && <Empty title="No agents match your filter" />}

      {groups.map((key) => (
        <section key={key} style={{ marginBottom: "24px" }}>
          <h3><span className="tag" style={{ "--hue": hue(key) } as React.CSSProperties}>{departments.get(key) ?? sentence(key)}</span></h3>
          <ul className="agents">
            {pagedAgents.filter((a) => a.department === key).map((a) => (
              <li key={a.id} className={`card ${a.active ? "" : "off"}`} style={{ display: "grid", gridTemplateColumns: a.avatar_glb ? "1fr 110px auto" : "1fr auto", gap: "16px", alignItems: "start" }}>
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
                {a.avatar_glb ? (
                  <div className="agent-avatar-box" title={a.title}>
                    {React.createElement("model-viewer", {
                      src: a.avatar_glb,
                      "auto-rotate": true,
                      "camera-controls": true,
                      "disable-zoom": true,
                      "shadow-intensity": "1",
                      style: { width: "110px", height: "110px", background: "transparent" }
                    })}
                  </div>
                ) : null}
                <div className="side" style={{ display: "flex", gap: "8px", alignItems: "center", flexDirection: "column" }}>
                  <Pill tone={a.active ? "ok" : "bad"}>{a.active ? "On" : "Switched off"}</Pill>
                  {admin && <button onClick={() => setOpen(a.id)}>Manage</button>}
                </div>
                <ul className="skills" style={{ gridColumn: "1 / -1" }}>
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
              </li>
            ))}
          </ul>
        </section>
      ))}

      {filteredAgents.length > 0 && (
        <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "16px", marginTop: "20px" }}>
          <span className="muted">
            Showing {startIndex + 1}–{Math.min(startIndex + pageSize, filteredAgents.length)} of {filteredAgents.length} agents
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>« Previous</button>
            <span className="muted" style={{ padding: "0 6px" }}>Page {safePage} of {totalPages}</span>
            <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next »</button>
          </div>
        </div>
      )}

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
  const [collections, setCollections] = useState<SkillCollection[] | null>(null);
  const [glbFiles, setGlbFiles] = useState<{ name: string; path: string }[]>([]);

  useEffect(() => {
    api<AIProvider[]>("/ai-providers").then(setProviders).catch(report);
    api<SkillCollection[]>("/skill-collections").then(setCollections).catch(report);
    api<{ name: string; path: string }[]>("/glb-files").then(setGlbFiles).catch(() => {});
  }, [report]);

  function applyTemplate(key: string) {
    setTemplate(key);
    const t = templates.find((x) => x.key === key);
    if (!t) return;
    setDraft((d) => ({
      ...d, title: t.title, purpose: t.purpose, job: t.job, department: t.department,
      may: [...t.may], sensitive: !!t.sensitive, manager: !!t.manager,
    }));
  }

  async function submit(form: FormData) {
    if (agent) {
      await api(`/agents/${agent.id}`, draft);
    } else {
      await api("/agents", draft);
    }
    done();
  }

  async function remove() {
    if (!agent || !confirm(`Delete agent ${agent.title}?`)) return;
    await api(`/agents/${agent.id}`, { delete: true });
    done();
  }

  return (
    <Modal title={agent ? `Manage ${agent.title}` : "Hire new agent"} submit={agent ? "Save changes" : "Hire agent"}
      onClose={onClose} onSubmit={submit}>
      {agent && !agent.builtin && (
        <div style={{ marginBottom: "12px", display: "flex", justifyContent: "flex-end" }}>
          <button type="button" onClick={remove} style={{ background: "#fee2e2", color: "#991b1b", border: "1px solid #fca5a5" }}>Delete agent</button>
        </div>
      )}
      <div className="tablist" role="tablist">
        {AGENT_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
            <strong>{t.label}</strong>
            <small>{t.hint}</small>
          </button>
        ))}
      </div>

      {tab === "profile" && (
        <div className="tab-pane">
          {!agent && templates.length > 0 && (
            <label>Template
              <select value={template} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="custom">Custom agent</option>
                {templates.map((t) => <option key={t.key} value={t.key}>{t.title} ({departments.get(t.department) ?? t.department})</option>)}
              </select>
            </label>
          )}
          <label>Agent title<input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} required maxLength={80} placeholder="e.g. Senior Accountant" /></label>
          <label>3D Avatar GLB Model / Character Profile
            <div style={{ display: "grid", gap: "8px" }}>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                <select style={{ flex: 1, minWidth: "180px" }} value={draft.avatar_glb} onChange={(e) => setDraft({ ...draft, avatar_glb: e.target.value })}>
                  <option value="">No 3D Avatar</option>
                  <option value="/glb/smartgirl.glb">Smart Girl (/glb/smartgirl.glb)</option>
                  {glbFiles.map((f) => <option key={f.path} value={f.path}>{f.name}</option>)}
                </select>
                <label className="button" style={{ cursor: "pointer", margin: 0, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <span>Upload GLB…</span>
                  <input type="file" accept=".glb" style={{ display: "none" }} onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const form = new FormData();
                      form.append("file", file);
                      const res = await fetch("/api/glb-upload", { method: "POST", headers: { "x-office": "1" }, body: form });
                      if (!res.ok) throw new Error("Upload failed");
                      const json = await res.json() as { path: string };
                      setDraft((d) => ({ ...d, avatar_glb: json.path }));
                      const updated = await api<{ name: string; path: string }[]>("/glb-files");
                      setGlbFiles(updated);
                    } catch (err) { report(err); }
                  }} />
                </label>
              </div>
              <input value={draft.avatar_glb} onChange={(e) => setDraft({ ...draft, avatar_glb: e.target.value })} placeholder="/glb/smartgirl.glb" maxLength={250} />
              {draft.avatar_glb && (
                <div style={{ width: 64, height: 64, background: "#f1f3f9", borderRadius: "8px", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid #e2e8f0" }}>
                  {React.createElement("model-viewer", {
                    src: draft.avatar_glb,
                    "auto-rotate": true,
                    "disable-zoom": true,
                    style: { width: "64px", height: "64px" }
                  })}
                </div>
              )}
            </div>
            <small className="muted">Select from available GLB models or upload a custom .glb character file to feature on the right side of this agent's card.</small>
          </label>
          <label>Purpose<input value={draft.purpose} onChange={(e) => setDraft({ ...draft, purpose: e.target.value })} maxLength={200} placeholder="One sentence summary of what this agent does" /></label>
          <label>System instructions / job description
            <textarea value={draft.job} onChange={(e) => setDraft({ ...draft, job: e.target.value })} rows={5} required maxLength={4000} placeholder="Detailed instructions for the AI model…" />
          </label>
          <div className="pair">
            <label>Department
              <select value={draft.department} onChange={(e) => setDraft({ ...draft, department: e.target.value })}>
                {[...departments.entries()].map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label>Location level
              <select value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value })}>
                <option value="*">All locations</option>
                {levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
              </select>
            </label>
          </div>
          <div className="checks">
            <label><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Active (running)</label>
            <label><input type="checkbox" checked={draft.manager} onChange={(e) => setDraft({ ...draft, manager: e.target.checked })} /> Department manager</label>
            <label><input type="checkbox" checked={draft.sensitive} onChange={(e) => setDraft({ ...draft, sensitive: e.target.checked })} /> Local model only (sensitive data)</label>
          </div>
        </div>
      )}

      {tab === "provider" && (
        <div className="tab-pane">
          <p className="hint">Choose which AI provider and model run this agent. If unselected, the office routes tasks automatically using the global default or local model for sensitive work.</p>
          <label>AI Provider
            <select value={draft.ai_provider} onChange={(e) => setDraft({ ...draft, ai_provider: e.target.value, ai_model: "" })}>
              <option value="">Default office router (automatic)</option>
              {providers?.map((p) => <option key={p.key} value={p.key}>{p.label} ({p.endpoint || p.key})</option>)}
            </select>
          </label>
          {draft.ai_provider && (
            <label>Model name override
              <input value={draft.ai_model} onChange={(e) => setDraft({ ...draft, ai_model: e.target.value })} placeholder="e.g. gpt-4o, claude-3-5-sonnet, llama3" maxLength={80} />
            </label>
          )}
        </div>
      )}

      {tab === "skills" && (
        <div className="tab-pane">
          {collections && collections.length > 0 && (
            <div className="collections-picker">
              <span className="muted">Quick apply collection:</span>
              <div className="row">
                {collections.map((c) => (
                  <button key={c.key} type="button" className="pill-btn" onClick={() => setDraft({ ...draft, may: [...c.skills] })}>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="muted" style={{ marginBottom: "8px" }}>Select the actions this agent is trusted to perform:</p>
          <div className="checks may-grid">
            {Object.keys(KIND_NAMES).map((k) => (
              <label key={k} className="may-card">
                <input type="checkbox" checked={draft.may.includes(k)} onChange={(e) => {
                  const set = new Set(draft.may);
                  if (e.target.checked) set.add(k); else set.delete(k);
                  setDraft({ ...draft, may: [...set] });
                }} />
                <div>
                  <strong>{kindName(k)}</strong>
                  <small>{KIND_HINTS[k] ?? ""}</small>
                </div>
              </label>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
