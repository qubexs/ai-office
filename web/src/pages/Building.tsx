import { useEffect, useState } from "react";
import { api, type Agent, type Department, type Level, type LogEntry, type Me, type Project, type SocialChannel, type Task } from "../api";
import type { Report } from "../App";
import { DeptPanel } from "./DeptPanel";
import { Empty, hue, KIND_NAMES, kindName, Modal, Pill, sentence, when } from "../ui";
import { useList } from "../useList";

const STATUS: Record<string, [string, string]> = { planned: ["Planned", "idle"], active: ["Active", "info"], on_hold: ["On hold", "warn"], done: ["Done", "ok"] };
const EMAIL = ["draft_email", "send_email"];
const TASK_KINDS = ["draft_email", "draft_document", "draft_invite", "file_document", "create_task", "update_crm", "send_email", "send_whatsapp", "send_telegram", "send_discord", "post_threads"];

type Props = { me: Me; levels?: Level[]; reload: () => void; levelCode?: string; projectId?: string; report: Report };
type Dialog = "level" | "rename" | "department" | "project";

export function Building({ me, levels, reload, levelCode, projectId, report }: Props) {
  const [dialog, setDialog] = useState<Dialog>();
  const [agentFor, setAgentFor] = useState<Department>();
  const [filter, setFilter] = useState<number>();
  const [projects, reloadProjects] = useList<Project>("/projects", report);
  if (!levels || !projects) return <p>Loading…</p>;

  const level = levels.find((l) => l.code === levelCode) ?? levels[0];
  const project = projects.find((p) => String(p.id) === projectId && p.level === level?.code);
  const admin = me.role === "admin";
  const refresh = () => { reload(); void reloadProjects(); };
  const act = (path: string, body: object = {}) => api(path, body).then(refresh, report);

  if (!level) return (
    <>
      <Empty title="No locations yet">{admin ? "Add the first location, then its departments." : "Ask an admin to give you a location."}</Empty>
      {admin && <button className="primary" onClick={() => setDialog("level")}>Add location</button>}
      {dialog === "level" && <LevelDialog onClose={() => setDialog(undefined)} refresh={refresh} />}
    </>
  );

  const selected = level.departments.find((d) => d.id === filter);
  const here = projects.filter((p) => p.level === level.code && (!selected || p.department_id === selected.id));

  return (
    <div className="building">
      <nav className="lift" aria-label="Levels">
        {admin && <button className="add-floor" onClick={() => setDialog("level")}>Add location</button>}
        {[...levels].reverse().map((l) => (
          <a key={l.code} href={`#building/${l.code}`} aria-current={l.code === level.code ? "true" : undefined} onClick={() => setFilter(undefined)}>
            <b>⌂</b>
            <span><strong>{l.name}</strong><small>{l.departments.length} departments, {projects.filter((p) => p.level === l.code).length} projects</small></span>
          </a>
        ))}
      </nav>

      {project ? (
        <ProjectView key={project.id} me={me} level={level} project={project} refresh={refresh} report={report} />
      ) : (
        <div className="floor">
          <div className="heading">
            <h2>{level.name}</h2>
            {admin && <div className="row">
              <button onClick={() => setDialog("rename")}>Rename</button>
              <button onClick={() => window.confirm(`Delete ${level.name}?`) && act(`/levels/${level.code}/delete`)}>Delete location</button>
            </div>}
          </div>

          <section aria-labelledby="departments">
            <div className="heading">
              <h3 id="departments">Departments</h3>
              {admin && <div className="row">
                {selected && <button onClick={() => setAgentFor(selected)}>Add agent to {selected.name}</button>}
                <button onClick={() => setDialog("department")}>Add department</button>
              </div>}
            </div>
            {level.departments.length ? (
              <div className="dept-layout">
              <ul className="departments">
                {level.departments.map((d) => (
                  <li key={d.id} style={{ "--hue": hue(d.key) } as React.CSSProperties} className={d.id === selected?.id ? "selected" : ""}>
                    <button className="tile" aria-pressed={d.id === selected?.id} onClick={() => setFilter(d.id === selected?.id ? undefined : d.id)}>
                      <strong>{d.name}</strong>
                      <span>{d.agents} {d.agents === 1 ? "agent" : "agents"}</span>
                      <span>{d.open} open {d.open === 1 ? "project" : "projects"}</span>
                    </button>
                    {admin && d.projects === 0 && <button className="remove" aria-label={`Delete ${d.name}`} title="Delete department"
                      onClick={() => window.confirm(`Delete the ${d.name} department from ${level.name}?`) && act(`/departments/${d.id}/delete`)}>×</button>}
                  </li>
                ))}
              </ul>
              <DeptPanel level={level.code} department={selected?.key} report={report} />
              </div>
            ) : <Empty title="No departments on this level">Add one before creating projects.</Empty>}
          </section>

          <section aria-labelledby="projects">
            <div className="heading">
              <h3 id="projects">{selected ? `${selected.name} projects` : "Projects"}</h3>
              <div className="row">
                {selected && <button onClick={() => setFilter(undefined)}>Show all departments</button>}
                {me.role !== "staff" && level.departments.length > 0 && <button className="primary" onClick={() => setDialog("project")}>Add project</button>}
              </div>
            </div>
            {here.length ? (
              <div className="card table">
                <table>
                  <thead><tr><th>Project</th><th>Department</th><th>Status</th><th>Tasks finished</th><th>Due</th></tr></thead>
                  <tbody>
                    {here.map((p) => (
                      <tr key={p.id}>
                        <td><a className="name" href={`#building/${level.code}/${p.id}`}>{p.name}</a>{p.description && <small>{p.description}</small>}</td>
                        <td><span className="tag" style={{ "--hue": hue(p.department) } as React.CSSProperties}>{p.department_name}</span></td>
                        <td><Pill tone={STATUS[p.status]?.[1]}>{STATUS[p.status]?.[0]}</Pill></td>
                        <td><span className="progress"><i style={{ width: `${p.tasks ? (p.finished / p.tasks) * 100 : 0}%` }} /></span>{p.finished} of {p.tasks}</td>
                        <td>{p.due || "No date"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty title="No projects here yet">A project holds the tasks you give to agents.</Empty>}
          </section>
        </div>
      )}

      {agentFor && <QuickAgentDialog levels={levels} level={level} department={agentFor} onClose={() => setAgentFor(undefined)} done={refresh} />}
      {dialog === "level" && <LevelDialog onClose={() => setDialog(undefined)} refresh={refresh} />}
      {dialog === "rename" && (
        <Modal title="Rename location" onClose={() => setDialog(undefined)} onSubmit={(f) => api(`/levels/${level.code}`, { name: f.get("name") }).then(refresh)}>
          <label>Name<input name="name" defaultValue={level.name} maxLength={60} required autoFocus /></label>
        </Modal>
      )}
      {dialog === "department" && (
        <Modal title={`Add department to ${level.name}`} submit="Add department" onClose={() => setDialog(undefined)}
          onSubmit={(f) => api("/departments", { level: level.code, name: f.get("name") }).then(refresh)}>
          <label>Name<input name="name" list="known" maxLength={60} required autoFocus placeholder="Marketing" /></label>
          <datalist id="known">{[...new Set(levels.flatMap((l) => l.departments.map((d) => d.name)))].map((n) => <option key={n} value={n} />)}</datalist>
          <p className="hint">A department with the same name on another level shares its agents.</p>
        </Modal>
      )}
      {dialog === "project" && (
        <Modal title={`Add project on ${level.name}`} submit="Add project" onClose={() => setDialog(undefined)}
          onSubmit={(f) => api("/projects", { ...Object.fromEntries(f), department_id: Number(f.get("department_id")) }).then(refresh)}>
          <label>Project name<input name="name" maxLength={60} required autoFocus /></label>
          <label>Department<select name="department_id" defaultValue={selected?.id}>
            {level.departments.map((d: Department) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
          <label>Description<textarea name="description" rows={3} maxLength={2000} /></label>
          <label>Due date<input name="due" type="date" /></label>
        </Modal>
      )}
    </div>
  );
}

function QuickAgentDialog({ levels, level, department, onClose, done }: {
  levels: Level[]; level: Level; department: Department; onClose: () => void; done: () => void;
}) {
  return (
    <Modal title={`Add agent to ${department.name}`} submit="Add agent" onClose={onClose}
      onSubmit={(f) => api("/agents", {
        title: f.get("title"), purpose: f.get("purpose"), job: f.get("job"), department: department.key,
        level: f.get("level"), may: f.getAll("may"), sensitive: f.has("sensitive"), active: f.has("active"), manager: f.has("manager"),
      }).then(done)}>
      <label>Name<input name="title" maxLength={60} required autoFocus placeholder="Support agent" /></label>
      <label>Purpose<input name="purpose" maxLength={300} placeholder="Own Telegram media relationships" /></label>
      <label>Instructions<textarea name="job" rows={3} maxLength={1000} required /></label>
      <label>Location<select name="level" defaultValue={level.code}>
        <option value="*">All locations</option>
        {levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select></label>
      <fieldset>
        <legend>Work this agent may do</legend>
        {Object.entries(KIND_NAMES).map(([kind, name]) => (
          <label key={kind} className="check"><input type="checkbox" name="may" value={kind} />{name}</label>
        ))}
      </fieldset>
      <label className="check"><input type="checkbox" name="sensitive" />Handles sensitive data (local model only)</label>
      <label className="check"><input type="checkbox" name="manager" />Department manager (plans projects)</label>
      <label className="check"><input type="checkbox" name="active" defaultChecked />Switched on</label>
      <p className="hint">A department can have as many agents as you need. Give each one its own instructions and permissions.</p>
    </Modal>
  );
}

function LevelDialog({ onClose, refresh }: { onClose: () => void; refresh: () => void }) {
  return (
    <Modal title="Add location" submit="Add location" onClose={onClose}
      onSubmit={(f) => api<{ code: string }>("/levels", { name: f.get("name") }).then(({ code }) => { refresh(); location.hash = `building/${code}`; })}>
      <label>Name<input name="name" maxLength={60} required autoFocus placeholder="Head Office" /></label>
    </Modal>
  );
}

function taskState(t: Task): [string, string] {
  if (t.proposed) return ["Suggested", "info"];
  if (!t.case_id) return ["Not started", "idle"];
  if (t.case_status === "failed" || t.action_status === "failed" || t.action_status === "unknown") return ["Failed", "bad"];
  if (t.action_status === "blocked") return ["Blocked", "bad"];
  if (t.action_status === "rejected") return ["Rejected", "bad"];
  if (t.action_status === "pending") return ["Needs approval", "warn"];
  if (t.action_status === "done") return ["Done", "ok"];
  return ["Agent working", "info"];
}

function ProjectView({ me, level, project, refresh, report }: { me: Me; level: Level; project: Project; refresh: () => void; report: Report }) {
  const [tasks, reload] = useList<Task>(`/projects/${project.id}/tasks`, report);
  const [agents] = useList<Agent>("/agents", report);
  const [adding, setAdding] = useState(false);
  const [inspecting, setInspecting] = useState<Task>();
  const [busy, setBusy] = useState("");
  const team = agents?.filter((a) => a.active && a.department === project.department && (a.level === "*" || a.level === level.code)
    && a.may.some((k) => TASK_KINDS.includes(k)));
  const update = () => { void reload(); refresh(); };
  const act = (path: string, body: object = {}) => api(path, body).then(update, report);
  const hasManager = agents?.some((a) => a.active && a.manager && a.department === project.department && (a.level === "*" || a.level === level.code));
  const suggested = tasks?.filter((t) => t.proposed && !t.case_id).length ?? 0;
  const ready = tasks?.filter((t) => !t.proposed && !t.case_id).length ?? 0;
  /** Planning calls the model, so it can take a while. */
  const longAct = async (key: string, path: string) => {
    setBusy(key);
    try { await api(path, {}); update(); } catch (e) { report(e); } finally { setBusy(""); }
  };

  return (
    <div className="floor">
      <a className="back" href={`#building/${level.code}`}>Back to {level.name}</a>
      <div className="heading">
        <div>
          <h2>{project.name}</h2>
          <p className="muted">{project.department_name}{project.due && `, due ${project.due}`}</p>
        </div>
        {me.role !== "staff" && <div className="row">
          <select aria-label="Project status" value={project.status} onChange={(e) => act(`/projects/${project.id}`, { status: e.target.value })}>
            {Object.entries(STATUS).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <button onClick={() => window.confirm(`Delete ${project.name}?`) &&
            api(`/projects/${project.id}/delete`, {}).then(() => { refresh(); location.hash = `building/${level.code}`; }, report)}>Delete</button>
        </div>}
      </div>
      {project.description && <p className="description">{project.description}</p>}

      <section aria-labelledby="tasks">
        <div className="heading">
          <h3 id="tasks">Tasks</h3>
          <div className="row">
            {me.role !== "staff" && <button disabled={!hasManager || !!busy} title={hasManager ? "" : "Mark an agent in this department as manager first"}
              onClick={() => longAct("plan", `/projects/${project.id}/plan`)}>{busy === "plan" ? "Manager is planning…" : "Ask manager to plan"}</button>}
            <button disabled={!ready || !!busy} onClick={() => longAct("run", `/projects/${project.id}/run`)}>Run all tasks{ready ? ` (${ready})` : ""}</button>
            <button className="primary" disabled={!team?.length} onClick={() => setAdding(true)}>Add task</button>
          </div>
        </div>
        {suggested > 0 && me.role !== "staff" && (
          <p className="banner">The manager suggested {suggested} {suggested === 1 ? "task" : "tasks"}. Nothing runs until you accept.
            {" "}<button className="primary" onClick={() => act(`/projects/${project.id}/accept`)}>Accept all</button>
            {" "}<button onClick={() => act(`/projects/${project.id}/discard`)}>Discard</button></p>
        )}
        {me.role !== "staff" && !hasManager && agents && <p className="muted">Tip: mark one agent in {project.department_name} as department manager and it can plan this project for you.</p>}
        {team && !team.length && <p className="banner">No agent in {project.department_name} can take tasks yet. <a href="#agents">Add an agent</a>.</p>}
        {tasks?.length ? (
          <div className="card table">
            <table>
              <thead><tr><th>Task</th><th>Agent</th><th>State</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {tasks.map((t) => {
                  const [label, tone] = taskState(t);
                  return (
                    <tr key={t.id}>
                      <td><strong>{t.title}</strong><small>{kindName(t.kind)}{t.recipient && ` to ${t.recipient}`}</small></td>
                      <td>{t.agent_title ?? t.agent}</td>
                      <td>{label === "Needs approval" ? <a href="#approvals"><Pill tone={tone}>{label}</Pill></a>
                        : label === "Blocked" || label === "Failed" ? <a href="#problems"><Pill tone={tone}>{label}</Pill></a> : <Pill tone={tone}>{label}</Pill>}</td>
                      <td className="end">{t.case_id ? <div className="row">
                        <button onClick={() => setInspecting(t)}>View result</button>
                        <small>Case {t.case_id}</small>
                      </div> : <div className="row">
                        {t.proposed && me.role !== "staff"
                          ? <button className="primary" onClick={() => act(`/tasks/${t.id}/accept`)}>Accept</button>
                          : <button className="primary" disabled={!!t.proposed} onClick={() => act(`/tasks/${t.id}/run`)}>Give to agent</button>}
                        <button onClick={() => act(`/tasks/${t.id}/delete`)}>Delete</button>
                      </div>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No tasks yet">Add a task, pick the agent, then give it to them.</Empty>}
      </section>
      {adding && team && <TaskDialog team={team} project={project} onClose={() => setAdding(false)} done={update} report={report} />}
      {inspecting && <TaskResult task={inspecting} onClose={() => setInspecting(undefined)} report={report} />}
    </div>
  );
}

interface ProducedDetail {
  kind?: string; model?: string; status?: string; problems?: string[];
  payload?: { to?: string; subject?: string; body?: string; vendor?: string; invoice_no?: string; po?: string; amount?: number; [key: string]: unknown };
}

function TaskResult({ task, onClose, report }: { task: Task; onClose: () => void; report: Report }) {
  const [entries, setEntries] = useState<LogEntry[]>();
  useEffect(() => {
    let alive = true;
    api<LogEntry[]>(`/cases/${task.case_id}/log`).then((list) => { if (alive) setEntries(list); }, report);
    return () => { alive = false; };
  }, [task.case_id, report]);

  const produced = entries?.filter((e) => e.event === "produced").map((e) => e.detail as ProducedDetail).at(-1);
  const payload = produced?.payload ?? {};
  const fields = Object.entries(payload).filter(([, value]) => value !== undefined && value !== null && String(value) !== "");
  const statusTone = task.action_status === "done" || task.action_status === "approved" ? "ok"
    : task.action_status === "pending" ? "warn"
    : task.action_status === "blocked" || task.action_status === "failed" || task.action_status === "unknown" ? "bad" : "idle";
  const execNote = entries?.filter((e) => ["executed", "failed", "approved", "rejected", "dismissed"].includes(e.event)).at(-1);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card task-result" role="dialog" aria-modal="true" aria-label={`Result for ${task.title}`} onClick={(e) => e.stopPropagation()}>
        <div className="card-head">
          <div><h3>{task.title}</h3><small>{task.agent_title ?? task.agent} · {kindName(task.kind)}{task.recipient && ` to ${task.recipient}`}</small></div>
          <button type="button" onClick={onClose} aria-label="Close result">✕</button>
        </div>
        <div className="event-row">
          <Pill tone={statusTone}>{sentence(task.action_status ?? task.case_status ?? "queued")}</Pill>
          <span className="event-chip">Case #{task.case_id}</span>
          {produced?.model && <span className="event-chip">Model: {produced.model}</span>}
          {task.details && task.details !== "Part of " + task.title.split(":")[0] && <span className="event-chip">{task.details}</span>}
        </div>

        {entries === undefined ? <p className="hint">Loading result…</p> : produced ? (
          <div className="result-box">
            {fields.length ? fields.map(([key, value]) => (
              <div key={key} className="result-field">
                <strong>{key === "to" ? "Recipient" : sentence(key)}</strong>
                {key === "body" || key === "subject" ? <pre>{String(value)}</pre> : <span>{String(value)}</span>}
              </div>
            )) : <p className="hint">The agent ran, but did not record any output.</p>}
          </div>
        ) : (
          <p className="hint-box">No output yet. The agent writes a result when the worker runs this case.</p>
        )}

        {produced?.problems?.length ? <p className="error">{produced.problems.join("; ")}</p> : null}
        {task.action_status === "pending" && <p className="hint-box">Waiting for human approval. <a href="#approvals" onClick={onClose}>Open Approvals →</a></p>}
        {(task.action_status === "blocked" || task.action_status === "failed" || task.action_status === "unknown") && (
          <p className="hint-box">This result needs attention. <a href="#problems" onClick={onClose}>Open Problems →</a></p>
        )}
        {execNote && (execNote.event === "executed" || execNote.event === "failed") && (
          <p className="hint">Worker {execNote.event === "executed" ? "finished" : "failed"}: {String((execNote.detail as { note?: string })?.note ?? "")}</p>
        )}

        {entries && entries.length > 0 && (
          <details className="result-log">
            <summary>Case history ({entries.length} events)</summary>
            <ul>
              {entries.map((e, i) => (
                <li key={i}><strong>{when(e.at)}</strong> — {e.actor}: {sentence(e.event)}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

function TaskDialog({ team, project, onClose, done, report }: {
  team: Agent[]; project: Project; onClose: () => void; done: () => void; report: Report;
}) {
  const [agentId, setAgentId] = useState(team[0]!.id);
  const [channels] = useList<SocialChannel>("/social-channels", report);
  const allowed = (team.find((a) => a.id === agentId) ?? team[0]!).may.filter((k) => TASK_KINDS.includes(k));
  const [picked, setKind] = useState(allowed[0]!);
  const kind = allowed.includes(picked) ? picked : allowed[0]!;
  const activeChannels = channels?.filter((c) => c.active) ?? [];
  return (
    <Modal title="Add task" submit="Add task" onClose={onClose}
      onSubmit={(f) => api(`/projects/${project.id}/tasks`, Object.fromEntries(f)).then(done)}>
      <label>Task<input name="title" maxLength={150} required autoFocus placeholder="Prepare the kickoff agenda" /></label>
      <label>Agent<select name="agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
        {team.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
      <label>Type of work<select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
        {allowed.map((k) => <option key={k} value={k}>{sentence(kindName(k))}</option>)}</select></label>
      {EMAIL.includes(kind) && <label>Recipient email<input name="recipient" type="email" required /></label>}
      {kind === "send_telegram" && <label>Telegram chat id or @channel<input name="recipient" required placeholder="@mediachannel or -1001234567890" /></label>}
      {kind === "send_discord" && <label>Discord channel ID<input name="recipient" required pattern="[0-9]{5,25}" title="Numeric Discord channel ID" placeholder="123456789012345678" /></label>}
      {kind === "send_social" && (activeChannels.length ? (
        <label>Social channel<select name="recipient" required>
          {activeChannels.map((c) => <option key={c.key} value={c.key}>{c.label} ({c.key})</option>)}
        </select></label>
      ) : (
        <p className="banner">No social channel is switched on yet. <a href="#settings">Add one in Settings</a>, then come back.</p>
      ))}
      <label>Instructions for the agent<textarea name="details" rows={4} maxLength={5000} /></label>
    </Modal>
  );
}
