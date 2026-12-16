import type { CSSProperties } from "react";
import type { DashboardData, Level } from "../api";
import type { Page, Report } from "../App";
import { Empty, kindName, Pill, sentence } from "../ui";
import { useData } from "../useList";
import { MoneyTrend, usd } from "./Accounting";

export const TONE: Record<string, string> = { queued: "idle", running: "info", done: "ok", failed: "bad", pending: "warn", approved: "info" };
export const workflowName = (key: string) => key === "task" ? "Project task" : sentence(key);

function Bar({ value, total, tone = "ok" }: { value: number; total: number; tone?: string }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return <span className="mini-bar"><i className={tone} style={{ width: `${pct}%` }} /></span>;
}

export function Dashboard({ levels, report, onNavigate }: { levels?: Level[]; report: Report; onNavigate: (page: Page) => void }) {
  const [data] = useData<DashboardData>("/dashboard", report);
  if (!data) return <p>Loading dashboard…</p>;
  const total = data.summary.queued + data.summary.running + data.summary.done + data.summary.failed;
  const completion = total ? Math.round((data.summary.done / total) * 100) : 0;
  const stats: [string, number, Page][] = [["Waiting for approval", data.pending, "approvals"], ["Problems", data.problems, "problems"],
    ["Cases in progress", data.summary.queued + data.summary.running, "cases"], ["Cases completed", data.summary.done, "cases"]];
  const levelName = (code: string) => code === "*" ? "All locations" : levels?.find((l) => l.code === code)?.name ?? code;
  const money = data.money;
  const running = data.actions.filter((a) => a.status === "running").length;

  return <>
    <div className="live-strip">
      <span className="live-dot" />
      <strong>Live office view</strong>
      <small>Refreshes every 5 seconds{running ? ` · ${running} running now` : ""}</small>
      <button type="button" onClick={() => onNavigate("reports")}>Open reports →</button>
    </div>

    <div className="card stats">
      {stats.map(([label, value, page]) => <button key={label} onClick={() => onNavigate(page)}>
        <strong>{value}</strong>{label}
      </button>)}
    </div>

    <div className="columns dashboard-grid">
      <section className="card progress-card">
        <div className="card-head"><h3>Office progress</h3><Pill tone="ok">{completion}% complete</Pill></div>
        <div className="progress-hero">
          <div className="donut" style={{ "--p": `${completion * 3.6}deg` } as CSSProperties}>
            <div><strong>{completion}%</strong><span>{data.summary.done} of {total}</span></div>
          </div>
          <div className="status-bars">
            {([["Queued", data.summary.queued, "idle"], ["Running", data.summary.running, "info"], ["Completed", data.summary.done, "ok"], ["Failed", data.summary.failed, "bad"]] as const).map(([label, value, tone]) => (
              <div key={label} className="status-row">
                <span>{label}</span>
                <Bar value={value} total={Math.max(1, total)} tone={tone} />
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </div>

        <div className="progress-lists">
          <div>
            <h4>By department</h4>
            {data.departmentProgress.length ? data.departmentProgress.map((d) => (
              <div key={d.department} className="work-row">
                <div><strong>{sentence(d.department)}</strong><small>{d.done} done · {d.active} active · {d.failed} failed</small></div>
                <div className="work-progress"><Bar value={d.done} total={d.total || 1} /><span>{d.total ? Math.round((d.done / d.total) * 100) : 0}%</span></div>
              </div>
            )) : <p className="muted">No cases yet.</p>}
          </div>
          <div>
            <h4>By location</h4>
            {data.locationProgress.length ? data.locationProgress.map((l) => (
              <div key={l.floor} className="work-row">
                <div><strong>{levelName(l.floor)}</strong><small>{l.done} done · {l.active} active · {l.failed} failed</small></div>
                <div className="work-progress"><Bar value={l.done} total={l.total || 1} /><span>{l.total ? Math.round((l.done / l.total) * 100) : 0}%</span></div>
              </div>
            )) : <p className="muted">No cases yet.</p>}
          </div>
        </div>
      </section>

      <section className="card money-card">
        <div className="card-head"><h3>Current $ flow</h3>{money && <button type="button" className="link-btn" onClick={() => onNavigate("accounting")}>Accounting →</button>}</div>
        {money ? <>
          <div className="money-hero">
            <div><span>Net cash flow</span><strong className={money.netFlow >= 0 ? "amount-in" : "amount-out"}>{usd(money.netFlow)}</strong></div>
            <div className="money-pair">
              <div><span>Money in</span><strong className="amount-in">{usd(money.inflow)}</strong></div>
              <div><span>Money out</span><strong className="amount-out">{usd(money.outflow)}</strong></div>
            </div>
          </div>
          <div className="flow-bars">
            <div><span>In</span><div className="flow-track"><i className="flow-in" style={{ width: `${Math.min(100, (money.inflow / Math.max(1, money.inflow, money.outflow, money.pendingTotal)) * 100)}%` }} /></div></div>
            <div><span>Out</span><div className="flow-track"><i className="flow-out" style={{ width: `${Math.min(100, (money.outflow / Math.max(1, money.inflow, money.outflow, money.pendingTotal)) * 100)}%` }} /></div></div>
            <div><span>Pending</span><div className="flow-track"><i className="flow-pending" style={{ width: `${Math.min(100, (money.pendingTotal / Math.max(1, money.inflow, money.outflow, money.pendingTotal)) * 100)}%` }} /></div></div>
          </div>
          <div className="money-meta">
            <div><span>Pending approvals</span><strong>{usd(money.pendingTotal)}</strong></div>
            <div><span>Open purchase orders</span><strong>{usd(money.openPoAmount)}</strong><small>{money.openPoCount} orders</small></div>
            <div><span>Blocked / failed value</span><strong>{usd(money.problemsAmount)}</strong></div>
          </div>
          <MoneyTrend data={money} />
        </> : <Empty title="Finance view only">Money flow is visible to admin and finance users.</Empty>}
      </section>
    </div>

    <div className="columns">
      <section className="card">
        <div className="card-head"><h3>Agents working now</h3><span className="live-badge"><i className="live-dot" /> live</span></div>
        {data.agentProgress.length ? <ul className="agent-live">{data.agentProgress.map((a) => (
          <li key={a.agent}>
            <div className="agent-name">
              <span className={`pulse-dot ${a.running ? "on" : a.pending ? "wait" : ""}`} />
              <div><strong>{a.title ?? sentence(a.agent)}</strong><small>{a.department ? sentence(a.department) : "—"} · {a.total} action{a.total === 1 ? "" : "s"}</small></div>
            </div>
            <div className="agent-metrics">
              {!!a.running && <Pill tone="info">{a.running} running</Pill>}
              {!!a.pending && <Pill tone="warn">{a.pending} waiting</Pill>}
              {!!a.problems && <Pill tone="bad">{a.problems} problem{a.problems === 1 ? "" : "s"}</Pill>}
              <Bar value={a.done} total={a.total || 1} />
              <small>{a.done}/{a.total} done</small>
            </div>
          </li>
        ))}</ul> : <Empty title="No agent activity yet" />}
      </section>

      <section className="card">
        <div className="card-head"><h3>Work in progress</h3><span className="muted">{data.actions.length} item{data.actions.length === 1 ? "" : "s"}</span></div>
        {data.actions.length ? <ul className="activity live-activity">{data.actions.map((a) => (
          <li key={a.id}>
            <div><strong>{kindName(a.kind)}</strong><small>Case {a.case_id}, {a.agent} agent</small></div>
            <Pill tone={TONE[a.status]}>{a.status === "running" && <i className="inline-pulse" />}{sentence(a.status)}</Pill>
          </li>))}</ul>
          : <Empty title="Nothing in progress" />}
      </section>
    </div>

    <section className="card">
      <div className="card-head"><h3>Recent cases</h3><button type="button" className="link-btn" onClick={() => onNavigate("cases")}>View all →</button></div>
      {data.cases.length ? <ul className="activity case-grid">{data.cases.slice(0, 8).map((c) => (
        <li key={c.id}>
          <div><strong>{workflowName(c.workflow)}</strong><small>Case {c.id}, {levelName(c.floor)}</small></div>
          <Pill tone={TONE[c.status]}>{sentence(c.status)}</Pill>
        </li>))}</ul>
        : <Empty title="No cases yet">Start one from the Cases page or a project task.</Empty>}
    </section>
  </>;
}
