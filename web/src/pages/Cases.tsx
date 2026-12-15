import { useEffect, useState, type FormEvent } from "react";
import { api, type Case, type Level, type LogEntry, type Me, type Workflow } from "../api";
import type { Report } from "../App";
import { Empty, Pill, sentence, when } from "../ui";
import { useList } from "../useList";
import { TONE, workflowName } from "./Dashboard";

const LONG = ["message", "invoice_text", "scope"];

export function Cases({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [key, setKey] = useState("onboarding");
  const [log, setLog] = useState<{ id: number; entries: LogEntry[] }>();
  const [cases, load] = useList<Case>("/cases", report);
  useEffect(() => { api<Workflow[]>("/workflows").then(setWorkflows, report); }, [report]);
  const flow = workflows.find((w) => w.key === key);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const { floor, ...input } = Object.fromEntries(new FormData(form));
    try {
      await api("/cases", { workflow: key, input, ...(floor ? { floor } : {}) });
      form.reset();
      void load();
    } catch (e) {
      report(e);
    }
  }

  return (
    <div className="columns form-list">
      <form className="card" onSubmit={start} key={key}>
        <h3>Start a case</h3>
        <label>Workflow
          <select value={key} onChange={(e) => setKey(e.target.value)}>
            {workflows.map((w) => <option key={w.key} value={w.key}>{w.title}</option>)}
          </select>
        </label>
        {me.floor === "*" && levels && (
          <label>Level<select name="floor">{levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
        )}
        {flow?.fields.map((field) => (
          <label key={field}>{sentence(field)}
            {LONG.includes(field)
              ? <textarea name={field} rows={4} required />
              : <input name={field} type={field === "due" ? "date" : field === "email" || field === "from" ? "email" : "text"} required />}
          </label>
        ))}
        <button type="submit" className="primary">Start case</button>
      </form>
      <div>
        {cases?.length ? (
          <div className="card table">
            <table>
              <thead><tr><th>Case</th><th>Workflow</th><th>Level</th><th>Status</th><th><span className="sr">Log</span></th></tr></thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.id}>
                    <td>{c.id}</td><td>{workflowName(c.workflow)}</td>
                    <td>{levels?.find((l) => l.code === c.floor)?.name ?? "All locations"}</td>
                    <td><Pill tone={TONE[c.status]}>{sentence(c.status)}</Pill>{c.error && <small>{c.error}</small>}</td>
                    <td className="end"><button onClick={() => api<LogEntry[]>(`/cases/${c.id}/log`).then((entries) => setLog({ id: c.id, entries }), report)}>View log</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="No cases yet">Fill in the form to start the first one.</Empty>}
        {log && (
          <div className="card">
            <div className="heading"><h3>Log for case {log.id}</h3><button onClick={() => setLog(undefined)}>Close</button></div>
            {log.entries.map((e, i) => (
              <details key={i}>
                <summary>{when(e.at)}: {e.actor}, {sentence(e.event).toLowerCase()}</summary>
                <pre>{JSON.stringify(e.detail, null, 2)}</pre>
              </details>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
