import { useEffect, useState } from "react";
import { api, type Agent, type HireTemplate, type Level, type Me } from "../api";
import type { Report } from "../App";
import { Empty, hue, KIND_NAMES, kindName, Modal, Pill, sentence } from "../ui";
import { useList } from "../useList";

interface Draft {
  title: string; purpose: string; job: string; department: string; level: string;
  may: string[]; sensitive: boolean; active: boolean; manager: boolean;
}
const fromAgent = (a: Agent): Draft => ({
  title: a.title, purpose: a.purpose ?? "", job: a.job, department: a.department, level: a.level,
  may: [...a.may], sensitive: a.sensitive, active: a.active, manager: a.manager,
});
const blank = (department: string): Draft => ({
  title: "", purpose: "", job: "", department, level: "*", may: [], sensitive: false, active: true, manager: false,
});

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
        <p className="muted">Each hired agent gets a unique name, purpose and its own skills. A person still approves sensitive work.</p>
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
        <AgentDialog key={open || "new"} agent={editing} templates={templates} departments={departments} levels={levels}
          onClose={() => setOpen(undefined)} done={() => { setOpen(undefined); void load(); }} />
      )}
    </>
  );
}

function AgentDialog({ agent, templates, departments, levels, onClose, done }: {
  agent?: Agent; templates: HireTemplate[]; departments: Map<string, string>; levels: Level[];
  onClose: () => void; done: () => void;
}) {
  const keys = [...departments.keys()];
  const [template, setTemplate] = useState("custom");
  const [draft, setDraft] = useState<Draft>(() => agent ? fromAgent(agent) : blank(keys[0] ?? "admin"));

  function applyTemplate(key: string) {
    setTemplate(key);
    const t = templates.find((item) => item.key === key);
    if (!t) {
      if (!agent) setDraft(blank(keys[0] ?? "admin"));
      return;
    }
    setDraft({
      title: t.title, purpose: t.purpose, job: t.job,
      department: departments.has(t.department) ? t.department : keys[0] ?? t.department,
      level: t.level, may: [...t.may], sensitive: Boolean(t.sensitive), active: true, manager: Boolean(t.manager),
    });
  }
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const toggle = (kind: string) => setDraft((d) => ({
    ...d, may: d.may.includes(kind) ? d.may.filter((k) => k !== kind) : [...d.may, kind],
  }));

  async function submit() {
    if (!draft.may.length) throw new Error("choose at least one skill this agent may do");
    await api(agent ? `/agents/${agent.id}` : "/agents", {
      title: draft.title, purpose: draft.purpose, job: draft.job,
      department: agent?.builtin ? agent.department : draft.department,
      level: agent?.builtin ? agent.level : draft.level,
      may: draft.may, sensitive: draft.sensitive, active: draft.active, manager: draft.manager,
    });
  }

  return (
    <Modal title={agent ? `Manage ${agent.title}` : "Hire an agent"} submit={agent ? "Save changes" : "Hire agent"}
      onClose={onClose} onSubmit={submit}>
      {!agent && (
        <label>Ready-made role
          <select name="template" value={template} onChange={(e) => applyTemplate(e.target.value)}>
            <option value="custom">Custom agent</option>
            {templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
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
      <fieldset>
        <legend>Skills this agent may use</legend>
        {Object.entries(KIND_NAMES).map(([kind, name]) => (
          <label key={kind} className="check"><input type="checkbox" name="may" value={kind}
            checked={draft.may.includes(kind)} onChange={() => toggle(kind)} />{name}</label>
        ))}
      </fieldset>
      <label className="check"><input type="checkbox" name="sensitive" checked={draft.sensitive}
        onChange={(e) => set("sensitive", e.target.checked)} />Handles sensitive data (local model only)</label>
      <label className="check"><input type="checkbox" name="manager" checked={draft.manager}
        onChange={(e) => set("manager", e.target.checked)} />Department manager (plans projects and gives tasks to the other agents)</label>
      <label className="check"><input type="checkbox" name="active" checked={draft.active}
        onChange={(e) => set("active", e.target.checked)} />Switched on</label>
      <p className="hint">Ready-made roles fill the name, purpose, instructions and skills for you. Money and delete work always needs a person to approve it.{agent && " Changing the instructions resets this agent's trust."}</p>
    </Modal>
  );
}
