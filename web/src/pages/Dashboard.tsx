import type { DashboardData, Level } from "../api";
import type { Page, Report } from "../App";
import { Empty, kindName, Pill, sentence } from "../ui";
import { useData } from "../useList";

export const TONE: Record<string, string> = { queued: "idle", running: "info", done: "ok", failed: "bad", pending: "warn", approved: "info" };
export const workflowName = (key: string) => key === "task" ? "Project task" : sentence(key);

export function Dashboard({ levels, report, onNavigate }: { levels?: Level[]; report: Report; onNavigate: (page: Page) => void }) {
  const [data] = useData<DashboardData>("/dashboard", report);
  if (!data) return <p>Loading…</p>;
  const stats: [string, number, Page][] = [["Waiting for approval", data.pending, "approvals"], ["Problems", data.problems, "problems"],
    ["Cases in progress", data.summary.queued + data.summary.running, "cases"], ["Cases completed", data.summary.done, "cases"]];
  const levelName = (code: string) => levels?.find((l) => l.code === code)?.name ?? "All locations";
  return <>
    <div className="card stats">
      {stats.map(([label, value, page]) => <button key={label} onClick={() => onNavigate(page)}><strong>{value}</strong>{label}</button>)}
    </div>
    <div className="columns">
      <section className="card">
        <h3>Work in progress</h3>
        {data.actions.length ? <ul className="activity">{data.actions.map((a) => (
          <li key={a.id}><div><strong>{kindName(a.kind)}</strong><small>Case {a.case_id}, {a.agent} agent</small></div>
            <Pill tone={TONE[a.status]}>{sentence(a.status)}</Pill></li>))}</ul>
          : <Empty title="Nothing in progress" />}
      </section>
      <section className="card">
        <h3>Recent cases</h3>
        {data.cases.length ? <ul className="activity">{data.cases.slice(0, 8).map((c) => (
          <li key={c.id}><div><strong>{workflowName(c.workflow)}</strong><small>Case {c.id}, {levelName(c.floor)}</small></div>
            <Pill tone={TONE[c.status]}>{sentence(c.status)}</Pill></li>))}</ul>
          : <Empty title="No cases yet">Start one from the Cases page or a project task.</Empty>}
      </section>
    </div>
  </>;
}
