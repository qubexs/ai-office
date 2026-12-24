import React, { useState, type CSSProperties } from "react";
import type { DashboardData, Level } from "../api";
import type { Page, Report } from "../App";
import { Empty, kindName, Pill, sentence, when, WORKER_STATES } from "../ui";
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
  const [moneyOpen, setMoneyOpen] = useState(false);
  const [modelMode, setModelMode] = useState<"orbit" | "glb">("glb");

  // Pagination for Agents working card
  const [agentPageSize, setAgentPageSize] = useState(10);
  const [agentPage, setAgentPage] = useState(1);

  // Pagination for Work in progress card
  const [actionPageSize, setActionPageSize] = useState(10);
  const [actionPage, setActionPage] = useState(1);

  if (!data) return <p>Loading dashboard…</p>;
  const total = data.summary.queued + data.summary.running + data.summary.done + data.summary.failed;
  const completion = total ? Math.round((data.summary.done / total) * 100) : 0;
  const stats: [string, number, Page][] = [["Waiting for approval", data.pending, "approvals"], ["Problems", data.problems, "problems"],
    ["Cases in progress", data.summary.queued + data.summary.running, "cases"], ["Cases completed", data.summary.done, "cases"]];
  const levelName = (code: string) => code === "*" ? "All locations" : levels?.find((l) => l.code === code)?.name ?? code;
  const money = data.money;
  const running = data.actions.filter((a) => a.status === "running").length;

  const agentList = data.agentProgress ?? [];
  const agentTotalPages = Math.max(1, Math.ceil(agentList.length / agentPageSize));
  const safeAgentPage = Math.min(agentPage, agentTotalPages);
  const agentStartIndex = (safeAgentPage - 1) * agentPageSize;
  const pagedAgents = agentList.slice(agentStartIndex, agentStartIndex + agentPageSize);

  const actionList = data.actions ?? [];
  const actionTotalPages = Math.max(1, Math.ceil(actionList.length / actionPageSize));
  const safeActionPage = Math.min(actionPage, actionTotalPages);
  const actionStartIndex = (safeActionPage - 1) * actionPageSize;
  const pagedActions = actionList.slice(actionStartIndex, actionStartIndex + actionPageSize);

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
      <div className="stats-glb-symbol" title="Click to toggle 3D model view" onClick={() => setModelMode(modelMode === "glb" ? "orbit" : "glb")}>
        <div className="glb-orbit">
          <svg className="glb-symbolic-ring" viewBox="0 0 64 64" width="46" height="46">
            <circle cx="32" cy="32" r="28" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="42 20" opacity="0.6" />
            <circle cx="32" cy="32" r="20" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="20 15" opacity="0.4" />
          </svg>
          {modelMode === "glb" ? (
            <div className="glb-model-viewport" title="smartgirl.glb agent character">
              {React.createElement("model-viewer", {
                src: "/glb/smartgirl.glb",
                alt: "Smart Girl Agent Character",
                "auto-rotate": true,
                "camera-controls": true,
                "disable-zoom": true,
                "interaction-prompt": "none",
                "shadow-intensity": "1",
                style: { width: "46px", height: "46px", background: "transparent" }
              })}
            </div>
          ) : (
            <div className="glb-avatar-cube">
              <div className="cube-face front">AI</div>
              <div className="cube-face back">⚡</div>
              <div className="cube-face right">⚙</div>
              <div className="cube-face left">📊</div>
              <div className="cube-face top">🌐</div>
              <div className="cube-face bottom">✨</div>
            </div>
          )}
        </div>
        <div className="glb-symbol-label">
          <strong>Smart Girl Agent</strong>
          <small>{running ? `${running} running` : "Background active"}</small>
        </div>
      </div>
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

      <section className="card money-card-compact" onClick={() => money && setMoneyOpen(true)} title="Click to view full visual live money flow">
        <div className="card-head">
          <h3>Current $ flow</h3>
          <span className="link-btn">View full →</span>
        </div>
        {money ? (
          <div className="money-compact-body">
            <div>
              <span>Net cash flow</span>
              <strong className={money.netFlow >= 0 ? "amount-in" : "amount-out"}>{usd(money.netFlow)}</strong>
            </div>
            <div className="flow-mini-track">
              <i className="flow-in" style={{ width: `${Math.min(100, (money.inflow / Math.max(1, money.inflow + money.outflow)) * 100)}%` }} title="Inflow" />
              <i className="flow-out" style={{ width: `${Math.min(100, (money.outflow / Math.max(1, money.inflow + money.outflow)) * 100)}%` }} title="Outflow" />
            </div>
            <small>{money.inflowCount} inflow · {money.outflowCount} outflow · {usd(money.pendingTotal)} pending</small>
          </div>
        ) : <Empty title="Finance view only">Visible to admin &amp; finance.</Empty>}
      </section>
    </div>

    {moneyOpen && money && (
      <div className="modal-backdrop" onClick={() => setMoneyOpen(false)}>
        <div className="modal-card money-modal" onClick={(e) => e.stopPropagation()}>
          <div className="card-head">
            <h3>Live $ Flow &amp; Financial Intelligence</h3>
            <button type="button" onClick={() => setMoneyOpen(false)}>✕</button>
          </div>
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
          <div className="dialog-actions" style={{ marginTop: 16 }}>
            <button type="button" className="primary" onClick={() => { setMoneyOpen(false); onNavigate("accounting"); }}>Open full Accounting page →</button>
          </div>
        </div>
      </div>
    )}

    <section className="card node-panel">
      <div className="card-head">
        <div>
          <h3>Background worker nodes</h3>
          <small className="muted">Live node states · refreshes every 5 seconds</small>
        </div>
        <div className="node-summary">
          <Pill tone={data.workerSummary.active ? "ok" : "idle"}>{data.workerSummary.active} active</Pill>
          {!!data.workerSummary.running && <Pill tone="ok"><i className="inline-pulse" />{data.workerSummary.running} running</Pill>}
          {!!data.workerSummary.evaluating && <Pill tone="info"><i className="inline-pulse" />{data.workerSummary.evaluating} evaluating</Pill>}
          {!!data.workerSummary.waiting && <Pill tone="idle">{data.workerSummary.waiting} waiting</Pill>}
          {!!data.workerSummary.onHold && <Pill tone="warn">{data.workerSummary.onHold} on hold</Pill>}
          {!!data.workerSummary.inactive && <Pill tone="bad">{data.workerSummary.inactive} inactive</Pill>}
          <button type="button" className="link-btn" onClick={() => onNavigate("runtime")}>Runtime &amp; nodes →</button>
        </div>
      </div>
      {data.workers.length ? (
        <div className="dash-node-grid">
          {data.workers.map((w) => {
            const meta = WORKER_STATES[w.state] ?? { label: sentence(w.state), tone: "idle" };
            const dot = w.state === "running" || w.state === "evaluating" ? "on" : w.state === "on_hold" ? "wait" : w.state === "inactive" ? "off" : "";
            const busy = w.state === "running" || w.state === "evaluating";
            return (
              <div key={w.id} className={`dash-node state-${w.state}`}>
                <div className="dash-node-head">
                  <div className="agent-name">
                    <span className={`pulse-dot ${dot}`} />
                    <div>
                      <strong>{w.name}</strong>
                      <small>
                        {w.departments.includes("*") ? "All departments" : w.departments.map(sentence).join(", ")}
                        {" · "}
                        {w.floors.includes("*") ? "All floors" : w.floors.map(sentence).join(", ")}
                      </small>
                    </div>
                  </div>
                  <Pill tone={meta.tone}>{meta.label}</Pill>
                </div>
                {busy ? (
                  <div className="dash-node-job">
                    {w.currentAgent && <strong>{sentence(w.currentAgent)}</strong>}
                    <span>{w.currentTask}{w.currentCaseId ? ` · Case #${w.currentCaseId}` : ""}</span>
                  </div>
                ) : w.state === "on_hold" ? (
                  <p className="dash-node-note">Office is stopped — this node is holding new work until agents resume.</p>
                ) : w.state === "waiting" ? (
                  <p className="dash-node-note">Online and waiting for queued work.</p>
                ) : (
                  <p className="dash-node-note">No recent heartbeat — check the worker process or container.</p>
                )}
                <div className="dash-node-foot">
                  <span>{w.processed} processed this session</span>
                  <span>{w.online ? `last seen ${w.ageSeconds}s ago` : `last seen ${when(w.lastSeen)}`}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty title="No background worker nodes yet">Start a worker on Windows with <code>npm run worker</code>, or run Docker Compose on Linux.</Empty>
      )}
    </section>

    <div className="columns">
      <section className="card">
        <div className="card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <div>
            <h3>Agents working now</h3>
            <span className="live-badge"><i className="live-dot" /> live</span>
          </div>
          <select value={agentPageSize} onChange={(e) => { setAgentPageSize(Number(e.target.value)); setAgentPage(1); }} style={{ width: "auto" }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>
        {pagedAgents.length ? (
          <>
            <ul className="agent-live">
              {pagedAgents.map((a) => (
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
              ))}
            </ul>
            {agentList.length > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
                <span className="muted">
                  Showing {agentStartIndex + 1}–{Math.min(agentStartIndex + agentPageSize, agentList.length)} of {agentList.length} agents
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button type="button" disabled={safeAgentPage <= 1} onClick={() => setAgentPage(safeAgentPage - 1)}>« Previous</button>
                  <span className="muted" style={{ padding: "0 6px" }}>Page {safeAgentPage} of {agentTotalPages}</span>
                  <button type="button" disabled={safeAgentPage >= agentTotalPages} onClick={() => setAgentPage(safeAgentPage + 1)}>Next »</button>
                </div>
              </div>
            )}
          </>
        ) : <Empty title="No agent activity yet" />}
      </section>

      <section className="card">
        <div className="card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
          <div>
            <h3>Work in progress</h3>
            <span className="muted">{actionList.length} item{actionList.length === 1 ? "" : "s"}</span>
          </div>
          <select value={actionPageSize} onChange={(e) => { setActionPageSize(Number(e.target.value)); setActionPage(1); }} style={{ width: "auto" }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>
        {pagedActions.length ? (
          <>
            <ul className="activity live-activity">
              {pagedActions.map((a) => (
                <li key={a.id}>
                  <div><strong>{kindName(a.kind)}</strong><small>Case {a.case_id}, {a.agent} agent</small></div>
                  <Pill tone={TONE[a.status]}>{a.status === "running" && <i className="inline-pulse" />}{sentence(a.status)}</Pill>
                </li>
              ))}
            </ul>
            {actionList.length > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
                <span className="muted">
                  Showing {actionStartIndex + 1}–{Math.min(actionStartIndex + actionPageSize, actionList.length)} of {actionList.length} items
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button type="button" disabled={safeActionPage <= 1} onClick={() => setActionPage(safeActionPage - 1)}>« Previous</button>
                  <span className="muted" style={{ padding: "0 6px" }}>Page {safeActionPage} of {actionTotalPages}</span>
                  <button type="button" disabled={safeActionPage >= actionTotalPages} onClick={() => setActionPage(safeActionPage + 1)}>Next »</button>
                </div>
              </div>
            )}
          </>
        ) : <Empty title="Nothing in progress" />}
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
