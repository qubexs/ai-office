import type { Level, ReportsData } from "../api";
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

function PerformanceTable({ title, rows, empty }: {
  title: string;
  empty: string;
  rows: { key: string; label: string; total: number; done: number; failed: number; open: number; completionRate: number }[];
}) {
  return (
    <section className="card table">
      <div className="report-head"><h3>{title}</h3></div>
      {rows.length ? (
        <table>
          <thead>
            <tr><th>{title.replace(/ report$/i, "")}</th><th>Cases</th><th>Completed</th><th>Open</th><th>Failed</th><th>Completion</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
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
      ) : <p className="report-empty">{empty}</p>}
    </section>
  );
}

export function Reports({ levels, report }: { levels?: Level[]; report: Report }) {
  const [data] = useData<ReportsData>("/reports", report);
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

      <div className="columns report-columns">
        <PerformanceTable title="Cases by department" empty="No case data yet."
          rows={data.byDepartment.map((r) => ({ key: r.department, label: sentence(r.department), total: r.total, done: r.done, failed: r.failed, open: r.open, completionRate: r.completionRate }))} />
        <PerformanceTable title="Cases by workflow" empty="No case data yet."
          rows={data.byWorkflow.map((r) => ({ key: r.workflow, label: workflowName(r.workflow), total: r.total, done: r.done, failed: r.failed, open: r.open, completionRate: r.completionRate }))} />
      </div>

      <PerformanceTable title="Cases by location" empty="No case data yet."
        rows={data.byLocation.map((r) => ({ key: r.floor, label: locationName(r.floor, r.name), total: r.total, done: r.done, failed: r.failed, open: r.open, completionRate: r.completionRate }))} />

      <section className="card table">
        <div className="report-head"><h3>Agent activity report</h3></div>
        {data.byAgent.length ? (
          <table>
            <thead><tr><th>Agent</th><th>Actions</th><th>Completed</th><th>Awaiting approval</th><th>Problems</th><th>Success</th></tr></thead>
            <tbody>
              {data.byAgent.map((a) => {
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
        ) : <Empty title="No agent activity yet">Actions appear here once agents process cases.</Empty>}
      </section>
    </>
  );
}
