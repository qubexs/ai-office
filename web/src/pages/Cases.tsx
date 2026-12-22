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

  // Pagination for Cases table
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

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

  const caseList = cases ?? [];
  const totalPages = Math.max(1, Math.ceil(caseList.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const pagedCases = caseList.slice(startIndex, startIndex + pageSize);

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
              : <input name={field} type={field === "due" ? "date" : field === "email" ? "email" : "text"} required />}
          </label>
        ))}
        <button type="submit" className="primary">Start case</button>
      </form>
      <div>
        {caseList.length ? (
          <div className="card table" style={{ padding: "16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
              <h3>Cases</h3>
              <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} style={{ width: "auto" }}>
                <option value={10}>10 per page</option>
                <option value={25}>25 per page</option>
                <option value={50}>50 per page</option>
              </select>
            </div>
            <table>
              <thead><tr><th>Case</th><th>Workflow</th><th>Level</th><th>Status</th><th><span className="sr">Log</span></th></tr></thead>
              <tbody>
                {pagedCases.map((c) => (
                  <tr key={c.id}>
                    <td>{c.id}</td><td>{workflowName(c.workflow)}</td>
                    <td>{levels?.find((l) => l.code === c.floor)?.name ?? "All locations"}</td>
                    <td><Pill tone={TONE[c.status]}>{sentence(c.status)}</Pill>{c.error && <small>{c.error}</small>}</td>
                    <td className="end"><button onClick={() => api<LogEntry[]>(`/cases/${c.id}/log`).then((entries) => setLog({ id: c.id, entries }), report)}>View log</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
              <span className="muted">
                Showing {startIndex + 1}–{Math.min(startIndex + pageSize, caseList.length)} of {caseList.length} cases
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>« Previous</button>
                <span className="muted" style={{ padding: "0 6px" }}>Page {safePage} of {totalPages}</span>
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next »</button>
              </div>
            </div>
          </div>
        ) : <Empty title="No cases yet">Fill in the form to start the first one.</Empty>}
        {log && (
          <div className="card" style={{ marginTop: "16px" }}>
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
