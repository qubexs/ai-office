import { useState } from "react";
import { api, type Agent, type Level, type Me } from "../api";
import type { Report } from "../App";
import { Empty, hue, KIND_NAMES, kindName, Modal, Pill, sentence } from "../ui";
import { useList } from "../useList";

export function Agents({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [agents, load] = useList<Agent>("/agents", report);
  const [open, setOpen] = useState<string>(); // agent id, or "" for a new one
  if (!agents || !levels) return <p>Loading…</p>;

  const departments = new Map(levels.flatMap((l) => l.departments.map((d) => [d.key, d.name] as const)));
  const groups = [...new Set(agents.map((a) => a.department))].sort();
  const admin = me.role === "admin";
  const editing = agents.find((a) => a.id === open);
  const trust = (verb: "promote" | "demote", agent: string, kind: string) => api(`/agents/${verb}`, { agent, kind }).then(load, report);

  return (
    <>
      <div className="heading">
        <p className="muted">Choose which work each agent may do, and how far it is trusted.</p>
        {admin && <button className="primary" onClick={() => setOpen("")}>Add agent</button>}
      </div>
      {!agents.length && <Empty title="No agents yet" />}
      {groups.map((key) => (
        <section key={key}>
          <h3><span className="tag" style={{ "--hue": hue(key) } as React.CSSProperties}>{departments.get(key) ?? sentence(key)}</span></h3>
          <ul className="agents">
            {agents.filter((a) => a.department === key).map((a) => (
              <li key={a.id} className={`card ${a.active ? "" : "off"}`}>
                <div className="who">
                  <strong>{a.title}</strong>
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
                          <button onClick={() => trust("promote", a.id, kind)}>Promote</button>
                          <button onClick={() => trust("demote", a.id, kind)}>Demote</button>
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
      {open !== undefined && (
        <Modal title={editing ? `Manage ${editing.title}` : "Add agent"} submit={editing ? "Save changes" : "Add agent"} onClose={() => setOpen(undefined)}
          onSubmit={(f) => api(editing ? `/agents/${editing.id}` : "/agents", {
            title: f.get("title"), job: f.get("job"), may: f.getAll("may"), sensitive: f.has("sensitive"), active: f.has("active"),
            // A built-in agent stays put, and disabled inputs are not sent.
            department: editing?.builtin ? editing.department : f.get("department"),
            level: editing?.builtin ? editing.level : f.get("level"),
          }).then(load)}>
          <label>Name<input name="title" defaultValue={editing?.title} maxLength={60} required autoFocus /></label>
          <label>Instructions<textarea name="job" rows={3} defaultValue={editing?.job} maxLength={1000} required /></label>
          <div className="pair">
            <label>Department<select name="department" defaultValue={editing?.department} disabled={editing?.builtin}>
              {[...departments].map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
            <label>Level<select name="level" defaultValue={editing?.level ?? "*"} disabled={editing?.builtin}>
              <option value="*">All levels</option>{levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
          </div>
          <fieldset>
            <legend>Work this agent may do</legend>
            {Object.entries(KIND_NAMES).map(([kind, name]) => (
              <label key={kind} className="check"><input type="checkbox" name="may" value={kind} defaultChecked={editing?.may.includes(kind)} />{name}</label>
            ))}
          </fieldset>
          <label className="check"><input type="checkbox" name="sensitive" defaultChecked={editing?.sensitive} />Handles sensitive data (local model only)</label>
          <label className="check"><input type="checkbox" name="active" defaultChecked={editing?.active ?? true} />Switched on</label>
          <p className="hint">Money and delete work always needs a person to approve it.{editing && " Changing the instructions resets this agent's trust."}</p>
        </Modal>
      )}
    </>
  );
}
