import type { Overview } from "../api";
import type { Report } from "../App";
import { Empty, Pill, sentence, when } from "../ui";
import { useData } from "../useList";
import { workflowName } from "./Dashboard";

const AGENT_STATE: Record<string, [string, string]> = {
  working: ["Working now", "info"], waiting: ["Waiting for approval", "warn"], queued: ["Queued", "info"], idle: ["Idle", "idle"], off: ["Switched off", "bad"],
};
const NODE_STATE: Record<string, [string, string]> = {
  running: ["Running", "info"], evaluating: ["Thinking", "info"], waiting: ["Waiting for work", "ok"], on_hold: ["On hold", "warn"], inactive: ["Offline", "bad"],
};
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const mb = (bytes: number) => bytes >= 1024 ** 3 ? gb(bytes) : `${Math.round(bytes / 1024 ** 2)} MB`;
const days = (seconds: number) => seconds >= 86400 ? `${Math.floor(seconds / 86400)} d ${Math.floor((seconds % 86400) / 3600)} h` : `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min`;
const ago = (s: number) => s < 5 ? "just now" : s < 60 ? `${s} s ago` : `${Math.floor(s / 60)} min ago`;
const money = (n: number, currency: string) => new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: n < 1 ? 4 : 2 }).format(n);

function Meter({ label, value, text, warn = 0.8 }: { label: string; value: number; text: string; warn?: number }) {
  const pct = Math.min(1, Math.max(0, value));
  return (
    <div className="meter">
      <div><span>{label}</span><strong>{text}</strong></div>
      <span className={`bar ${pct >= warn ? "hot" : ""}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}><i style={{ width: `${pct * 100}%` }} /></span>
    </div>
  );
}

/** What is happening in a department (or the whole location) right now. Refreshes every 5 seconds. */
export function DeptPanel({ level, department, report }: { level: string; department?: string; report: Report }) {
  const [data] = useData<Overview>(`/overview?level=${encodeURIComponent(level)}${department ? `&department=${encodeURIComponent(department)}` : ""}`, report);
  if (!data) return <div className="card dept-panel"><p className="muted">Loading…</p></div>;
  const { stats: s, server: v } = data;
  const tiles: [string, number | string, string?][] = [
    ["Open projects", s.openProjects, `${s.projects} in total`],
    ["Running now", s.running, `${s.queued} waiting for a node`],
    ["Needs approval", s.pending, s.pending ? "a person must decide" : "all clear"],
    ["Problems", s.problems + s.failed, s.problems + s.failed ? "check the Problems page" : "none"],
    ["Finished this week", s.doneWeek],
    ["AI cost, 30 days", money(s.cost, s.currency), `${s.tokens.toLocaleString()} tokens, ${s.calls} calls`],
  ];
  return (
    <div className="dept-panel">
      <div className="heading">
        <h3>{data.scope.name}</h3>
        <span className="live"><span className={`dot ${data.scope.stopped ? "off" : ""}`} />{data.scope.stopped ? "Agents stopped" : "Live, updates every 5 seconds"}</span>
      </div>

      <dl className="tiles">
        {tiles.map(([label, value, note]) => <div key={label}><dd>{value}</dd><dt>{label}</dt>{note && <small>{note}</small>}</div>)}
      </dl>

      <div className="panel-grid">
        <section className="card">
          <h4>Agents ({data.agents.length})</h4>
          {data.agents.length ? <ul className="live-list">
            {data.agents.map((a) => {
              const [label, tone] = AGENT_STATE[a.state]!;
              return (
                <li key={a.id} className={a.state}>
                  <div><strong>{a.title}</strong>{a.manager && <> <Pill tone="info">Manager</Pill></>}
                    <small>{a.task ? `${a.task}${a.node ? ` on ${a.node}` : ""}` : a.purpose || "No purpose written yet"}</small></div>
                  <div className="end"><Pill tone={tone}>{label}</Pill>
                    <small>{a.pending > 0 && `${a.pending} to approve, `}{a.doneWeek} done this week{a.problems > 0 && `, ${a.problems} problems`}</small></div>
                </li>
              );
            })}
          </ul> : <Empty title="No agents here yet">Hire one from the Agents page.</Empty>}
        </section>

        <section className="card">
          <h4>Server nodes ({data.nodes.length})</h4>
          {data.nodes.length ? <ul className="live-list">
            {data.nodes.map((n) => {
              const [label, tone] = NODE_STATE[n.state] ?? [sentence(n.state), "idle"];
              return (
                <li key={n.id}>
                  <div><strong>{n.name}</strong>
                    <small>{n.currentTask ?? `Serves ${n.departments.includes("*") ? "all departments" : n.departments.join(", ")}`}</small></div>
                  <div className="end"><Pill tone={tone}>{label}</Pill><small>{n.processed} done, seen {ago(n.ageSeconds)}</small></div>
                </li>
              );
            })}
          </ul> : <Empty title="No node is serving this">Start a worker with <code>npm run worker</code>.</Empty>}
        </section>

        <section className="card">
          <h4>Server resources <small>{v.host}</small></h4>
          <Meter label="CPU load" value={v.load / v.cores} text={`${v.load.toFixed(2)} of ${v.cores} cores`} />
          <Meter label="Memory in use" value={v.memUsed / v.memTotal} text={`${gb(v.memUsed)} of ${gb(v.memTotal)}`} />
          <dl className="facts">
            <div><dt>App memory</dt><dd>{mb(v.processMem)}</dd></div>
            <div><dt>Database size</dt><dd>{mb(v.dbBytes)}</dd></div>
            <div><dt>Work in queue</dt><dd>{v.queue}</dd></div>
            <div><dt>Server uptime</dt><dd>{days(v.uptime)}</dd></div>
          </dl>
        </section>

        <section className="card">
          <h4>Recent activity</h4>
          {data.activity.length ? <ul className="live-list">
            {data.activity.map((e, i) => (
              <li key={i}><div><strong>{sentence(e.event)}</strong><small>{e.actor}, case {e.case_id}, {workflowName(e.workflow)}</small></div>
                <small>{when(e.at)}</small></li>
            ))}
          </ul> : <Empty title="No activity yet" />}
        </section>
      </div>
    </div>
  );
}
