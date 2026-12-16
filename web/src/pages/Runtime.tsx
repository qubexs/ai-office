import type { CSSProperties } from "react";
import type { RuntimeData } from "../api";
import type { Report } from "../App";
import { Empty, Pill, sentence, when, WORKER_STATES } from "../ui";
import { useData } from "../useList";

const pct = (part: number, total: number) => (total ? Math.min(100, Math.round((part / total) * 100)) : 0);

function Meter({ value, total, tone = "ok" }: { value: number; total: number; tone?: string }) {
  const width = pct(value, total);
  return <span className="mini-bar runtime-meter"><i className={tone} style={{ width: `${width}%` }} /></span>;
}

export function Runtime({ report }: { report: Report }) {
  const [data, load] = useData<RuntimeData>("/runtime", report);
  if (!data) return <p>Loading runtime…</p>;

  const online = data.workers.filter((w) => w.online).length;
  const ws = data.workerSummary;
  const q = data.queues;
  const uptime = (() => {
    const s = data.server.uptimeSeconds;
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
  })();

  return (
    <>
      <div className="live-strip">
        <span className="live-dot" />
        <strong>Worker nodes &amp; queues</strong>
        <small>Refreshes every 5 seconds · server {data.server.platform} · Node {data.server.node} · up {uptime} · PID {data.server.pid}</small>
        <button type="button" onClick={() => void load()}>Refresh now</button>
      </div>

      <div className="kpi-grid runtime-kpis">
        <div className={`card kpi-card ${online ? "in" : "out"}`}><span>Workers online</span><strong>{online}/{data.workers.length}</strong><small>{ws.running} running · {ws.evaluating} evaluating · {ws.waiting} waiting</small></div>
        <div className="card kpi-card warn"><span>Queued cases</span><strong>{q.queuedCases}</strong><small>{q.runningCases} running · {q.totalCases} total</small></div>
        <div className="card kpi-card"><span>Approved queue</span><strong>{q.approvedActions}</strong><small>{q.runningActions} executing now</small></div>
        <div className="card kpi-card warn"><span>Waiting for approval</span><strong>{q.pendingApprovals}</strong><small>human review needed</small></div>
        <div className="card kpi-card out"><span>Problems</span><strong>{q.problems}</strong><small>blocked, failed or unknown</small></div>
        <div className="card kpi-card in"><span>Cases completed</span><strong>{q.doneCases}</strong><small>{q.failedCases} failed of {q.totalCases}</small></div>
      </div>

      <section className="runtime-section">
        <div className="card-head">
          <h3>Worker nodes</h3>
          <span className="muted">Dedicated workers claim their own departments; a wildcard worker covers new departments and offline specialists.</span>
        </div>
        {data.workers.length ? (
          <div className="worker-grid">
            {data.workers.map((w) => {
              const meta = WORKER_STATES[w.state] ?? { label: sentence(w.state), tone: "idle" };
              const dot = w.state === "running" || w.state === "evaluating" ? "on" : w.state === "on_hold" ? "wait" : w.state === "inactive" ? "off" : "";
              const job = w.state === "running" || w.state === "evaluating";
              return (
              <article key={w.id} className={`card worker-card ${w.online ? "" : "is-offline"} state-${w.state}`}>
                <div className="worker-head">
                  <div>
                    <strong>{w.name}</strong>
                    <small>{w.host}{w.pid ? ` · PID ${w.pid}` : ""}</small>
                  </div>
                  <Pill tone={meta.tone}>{meta.label}</Pill>
                </div>
                <div className="worker-scope">
                  {w.departments.map((d) => (
                    <span key={d} className="scope-chip" style={{ "--hue": [...d].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 280) } as CSSProperties}>
                      {d === "*" ? "All departments" : sentence(d)}
                    </span>
                  ))}
                  {w.floors.map((f) => <span key={f} className="scope-chip floor">{f === "*" ? "All floors" : sentence(f)}</span>)}
                </div>
                {job ? (
                  <div className="worker-job">
                    <span className={`pulse-dot ${dot}`} />
                    <div>
                      <strong>{w.currentAgent ? sentence(w.currentAgent) : "Workflow engine"}</strong>
                      <p>{w.currentTask}</p>
                      {w.currentCaseId && <small>Case #{w.currentCaseId}{w.currentKind ? ` · ${sentence(w.currentKind)}` : ""}</small>}
                    </div>
                  </div>
                ) : (
                  <div className="worker-idle"><span className={`pulse-dot ${dot}`} />{w.state === "on_hold" ? "On hold — office is stopped" : w.state === "waiting" ? "Waiting for queued work" : "No recent heartbeat"}</div>
                )}
                <dl className="worker-meta">
                  <div><dt>Session processed</dt><dd>{w.processed}</dd></div>
                  <div><dt>Started</dt><dd>{when(w.startedAt)}</dd></div>
                  <div><dt>Last seen</dt><dd>{w.online ? `${w.ageSeconds}s ago` : when(w.lastSeen)}</dd></div>
                </dl>
              </article>
            );})}
          </div>
        ) : (
          <div className="card"><Empty title="No worker has checked in yet">Start a worker with <code>npm run worker</code> on Windows, or <code>docker compose up -d</code> on Linux.</Empty></div>
        )}
      </section>

      <div className="columns runtime-grid">
        <section className="card table">
          <div className="report-head"><h3>Department queues &amp; progress</h3><span className="muted">{data.byDepartment.length} teams</span></div>
          {data.byDepartment.length ? (
            <table className="runtime-table">
              <thead><tr><th>Department</th><th className="num">Queued</th><th className="num">Running</th><th className="num">Done</th><th className="num">Failed</th><th className="num">Pending approval</th><th className="num">Approved queue</th><th>Progress</th></tr></thead>
              <tbody>
                {data.byDepartment.map((d) => (
                  <tr key={d.department}>
                    <td><strong>{sentence(d.department)}</strong><small>{d.total} cases · {d.totalActions} actions</small></td>
                    <td className="num">{d.queued}</td>
                    <td className="num">{d.running}</td>
                    <td className="num">{d.done}</td>
                    <td className="num">{d.failed}</td>
                    <td className="num">{d.pending}</td>
                    <td className="num">{d.approved + d.runningActions}</td>
                    <td><div className="progress-cell"><Meter value={d.done} total={d.total || 1} /><span>{d.completionRate}%</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No department work yet" />}
        </section>

        <section className="card table">
          <div className="report-head"><h3>Location queues &amp; progress</h3><span className="muted">{data.byFloor.length} locations</span></div>
          {data.byFloor.length ? (
            <table className="runtime-table">
              <thead><tr><th>Location</th><th className="num">Queued</th><th className="num">Running</th><th className="num">Done</th><th className="num">Failed</th><th>Progress</th></tr></thead>
              <tbody>
                {data.byFloor.map((f) => (
                  <tr key={f.floor}>
                    <td><strong>{f.name}</strong><small>{f.floor === "*" ? "All locations" : f.floor}</small></td>
                    <td className="num">{f.queued}</td>
                    <td className="num">{f.running}</td>
                    <td className="num">{f.done}</td>
                    <td className="num">{f.failed}</td>
                    <td><div className="progress-cell"><Meter value={f.done} total={f.total || 1} /><span>{f.completionRate}%</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty title="No location work yet" />}
        </section>
      </div>

      <section className="card table">
        <div className="report-head"><h3>Agent activity by queue</h3><span className="muted">{data.agents.length} agents with activity</span></div>
        {data.agents.length ? (
          <table className="runtime-table">
            <thead><tr><th>Agent</th><th>Department</th><th className="num">Running</th><th className="num">Pending approval</th><th className="num">Approved queue</th><th className="num">Done</th><th className="num">Problems</th><th>Completion</th></tr></thead>
            <tbody>
              {data.agents.map((a) => (
                <tr key={a.agent}>
                  <td><div className="agent-inline"><span className={`pulse-dot ${a.running ? "on" : a.pending ? "wait" : ""}`} /><div><strong>{a.title ?? sentence(a.agent)}</strong><small>{a.agent}{a.active ? "" : " · switched off"}</small></div></div></td>
                  <td>{sentence(a.department)}</td>
                  <td className="num">{a.running}</td>
                  <td className="num">{a.pending}</td>
                  <td className="num">{a.approved}</td>
                  <td className="num">{a.done}</td>
                  <td className="num">{a.problems}</td>
                  <td><div className="progress-cell"><Meter value={a.done} total={a.total || 1} /><span>{pct(a.done, a.total)}%</span></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No agent activity yet" />}
      </section>
    </>
  );
}
