import { useState } from "react";
import type { Level, ReportsData } from "../api";
import { api } from "../api";
import type { Report } from "../App";
import { Empty, Pill, sentence } from "../ui";
import { useData } from "../useList";
import { workflowName } from "./Dashboard";

const duration = (seconds: number | null) => {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86400).toFixed(1)}d`;
};

interface PerformanceRow {
  key: string;
  label: string;
  total: number;
  done: number;
  failed: number;
  open: number;
  completionRate: number;
}

function PerformanceTable({ title, rows, empty }: {
  title: string;
  empty: string;
  rows: PerformanceRow[];
}) {
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const pagedRows = rows.slice(startIndex, startIndex + pageSize);

  return (
    <section className="card table" style={{ padding: "16px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        {rows.length > 5 && (
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} style={{ width: "auto" }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        )}
      </div>
      {rows.length ? (
        <>
          <table>
            <thead>
              <tr><th>{title.replace(/ report$/i, "")}</th><th>Cases</th><th>Completed</th><th>Open</th><th>Failed</th><th>Completion</th></tr>
            </thead>
            <tbody>
              {pagedRows.map((r) => (
                <tr key={r.key}>
                  <td><strong>{r.label}</strong></td>
                  <td>{r.total}</td>
                  <td>{r.done}</td>
                  <td>{r.open}</td>
                  <td>{r.failed || <span className="muted">0</span>}</td>
                  <td><span className="report-progress"><i style={{ width: `${r.completionRate}%` }} /></span>{r.completionRate}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > pageSize && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
              <span className="muted">
                Showing {startIndex + 1}–{Math.min(startIndex + pageSize, rows.length)} of {rows.length} records
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>« Previous</button>
                <span className="muted" style={{ padding: "0 6px" }}>Page {safePage} of {totalPages}</span>
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next »</button>
              </div>
            </div>
          )}
        </>
      ) : <p className="report-empty">{empty}</p>}
    </section>
  );
}

export function Reports({ levels, report }: { levels?: Level[]; report: Report }) {
  const [data] = useData<ReportsData>("/reports", report);
  const [department, setDepartment] = useState("*");
  const [floor, setFloor] = useState("*");
  const [snapshotTitle, setSnapshotTitle] = useState("");
  const [snapshotMessage, setSnapshotMessage] = useState("");
  const departments = [...new Set(data?.byDepartment.map((row) => row.department) ?? [])].sort();
  const filteredDepartments = data?.byDepartment.filter((row) => department === "*" || row.department === department) ?? [];
  const filteredLocations = data?.byLocation.filter((row) => floor === "*" || row.floor === floor) ?? [];
  const [agentPageSize, setAgentPageSize] = useState(10);
  const [agentPage, setAgentPage] = useState(1);

  if (!data) return <p>Loading reports…</p>;
  const k = data.kpis;
  const cards: [string, string, string][] = [
    ["Total cases", String(k.totalCases), `${k.queuedCases + k.runningCases} open now`],
    ["Completion rate", `${k.completionRate}%`, `${k.doneCases} of ${k.totalCases} completed`],
    ["Avg resolution time", duration(k.avgResolutionSeconds), "From case opened to done"],
    ["Waiting for approval", String(k.waitingApproval), "Pending actions"],
    ["Problems", String(k.problems), "Blocked, failed or unknown"],
    ["Actions completed", `${k.doneActions}/${k.totalActions}`, "Agent actions delivered"],
    ["Active agents", `${k.activeAgents}/${k.totalAgents}`, "Switched on for your scope"],
    ["Failed cases", String(k.failedCases), "Need investigation"],
  ];
  const locationName = (floor: string, fallback: string) =>
    floor === "*" ? "All locations" : levels?.find((l) => l.code === floor)?.name ?? fallback;

  const agentRows = data.byAgent;
  const totalAgentPages = Math.max(1, Math.ceil(agentRows.length / agentPageSize));
  const safeAgentPage = Math.min(agentPage, totalAgentPages);
  const agentStartIndex = (safeAgentPage - 1) * agentPageSize;
  const pagedAgents = agentRows.slice(agentStartIndex, agentStartIndex + agentPageSize);

  return (
    <>
      <div className="kpi-grid">
        {cards.map(([label, value, hint]) => (
          <div key={label} className="card kpi-card">
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </div>

      <section className="card report-controls">
        <div><strong>Report scope</strong><small>Filter and save a department/level report snapshot.</small></div>
        <label>Department<select value={department} onChange={(e) => setDepartment(e.target.value)}><option value="*">All departments</option>{departments.map((d) => <option key={d} value={d}>{sentence(d)}</option>)}</select></label>
        <label>Level<select value={floor} onChange={(e) => setFloor(e.target.value)}><option value="*">All levels</option>{(levels ?? []).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></label>
        <a className="button" href="/api/reports/export.csv">Export CSV</a>
        <form onSubmit={async (event) => { event.preventDefault(); if (!snapshotTitle.trim()) return; try { await api("/report-snapshots", { title: snapshotTitle, department, floor, payload: { kpis: data.kpis, byDepartment: filteredDepartments, byLocation: filteredLocations } }); setSnapshotTitle(""); setSnapshotMessage("Report snapshot saved."); } catch (error) { report(error); } }}><input placeholder="Snapshot name" value={snapshotTitle} onChange={(e) => setSnapshotTitle(e.target.value)} /><button type="submit">Save</button></form>
        {snapshotMessage && <small className="ok-text">{snapshotMessage}</small>}
      </section>

      <div className="columns report-columns">
        <PerformanceTable title="Cases by department" empty="No case data yet."
          rows={filteredDepartments.map((r) => ({ key: r.department, label: sentence(r.department), total: r.total, done: r.done, failed: r.failed, open: r.open, completionRate: r.completionRate }))} />
        <PerformanceTable title="Cases by workflow" empty="No case data yet."
          rows={data.byWorkflow.map((r) => ({ key: r.workflow, label: workflowName(r.workflow), total: r.total, done: r.done, failed: r.failed, open: r.open, completionRate: r.completionRate }))} />
      </div>

      <PerformanceTable title="Cases by location" empty="No case data yet."
        rows={filteredLocations.map((r) => ({ key: r.floor, label: locationName(r.floor, r.name), total: r.total, done: r.done, failed: r.failed, open: r.open, completionRate: r.completionRate }))} />

      <section className="card table" style={{ padding: "16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h3 style={{ margin: 0 }}>Agent activity report</h3>
          {agentRows.length > 5 && (
            <select value={agentPageSize} onChange={(e) => { setAgentPageSize(Number(e.target.value)); setAgentPage(1); }} style={{ width: "auto" }}>
              <option value={10}>10 per page</option>
              <option value={25}>25 per page</option>
              <option value={50}>50 per page</option>
            </select>
          )}
        </div>
        {agentRows.length ? (
          <>
            <table>
              <thead><tr><th>Agent</th><th>Actions</th><th>Completed</th><th>Awaiting approval</th><th>Problems</th><th>Success</th></tr></thead>
              <tbody>
                {pagedAgents.map((a) => {
                  const rate = a.actions ? Math.round((a.done / a.actions) * 100) : 0;
                  return (
                    <tr key={a.agent}>
                      <td><strong>{sentence(a.agent)}</strong></td>
                      <td>{a.actions}</td>
                      <td>{a.done}</td>
                      <td>{a.pending ? <Pill tone="warn">{a.pending}</Pill> : 0}</td>
                      <td>{a.problems ? <Pill tone="bad">{a.problems}</Pill> : 0}</td>
                      <td><span className="report-progress"><i style={{ width: `${rate}%` }} /></span>{rate}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {agentRows.length > agentPageSize && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
                <span className="muted">
                  Showing {agentStartIndex + 1}–{Math.min(agentStartIndex + agentPageSize, agentRows.length)} of {agentRows.length} agents
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button type="button" disabled={safeAgentPage <= 1} onClick={() => setAgentPage(safeAgentPage - 1)}>« Previous</button>
                  <span className="muted" style={{ padding: "0 6px" }}>Page {safeAgentPage} of {totalAgentPages}</span>
                  <button type="button" disabled={safeAgentPage >= totalAgentPages} onClick={() => setAgentPage(safeAgentPage + 1)}>Next »</button>
                </div>
              </div>
            )}
          </>
        ) : <Empty title="No agent activity yet">Actions appear here once agents process cases.</Empty>}
      </section>
    </>
  );
}
