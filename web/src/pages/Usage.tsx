import { useState } from "react";
import type { AiUsageData } from "../api";
import type { Report } from "../App";
import { Empty, when } from "../ui";
import { useData } from "../useList";

const num = (n: number) => Math.round(n).toLocaleString();
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M`
  : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(Math.round(n)));
const money = (n: number) => {
  if (!n) return "$0.00";
  return n < 0.01 ? `$${n.toFixed(5)}` : `$${n.toFixed(2)}`;
};
const RANGES = [7, 30, 90, 365];

export function Usage({ report }: { report: Report }) {
  const [days, setDays] = useState(30);
  const [data, reload] = useData<AiUsageData>(`/ai-usage?days=${days}`, report);

  // Pagination for Recent calls table
  const [recentPageSize, setRecentPageSize] = useState(10);
  const [recentPage, setRecentPage] = useState(1);

  if (!data) return <p>Loading AI usage…</p>;

  const t = data.totals;
  const peak = Math.max(1, ...data.byDay.map((d) => d.total));
  const cards: [string, string, string][] = [
    ["Model calls", num(t.calls), `in the last ${data.days} days`],
    ["Total tokens", tokens(t.total), `${tokens(t.input)} in · ${tokens(t.output)} out`],
    ["Cost", money(t.cost), "USD, from the prices in Settings"],
    ["Average per call", money(t.calls ? t.cost / t.calls : 0), t.calls ? `${tokens(t.total / t.calls)} tokens per call` : "no calls yet"],
    ["Tracked since", data.firstAt ? when(data.firstAt) : "—", `${num(data.allCalls)} calls all time`],
    ["Last call", data.lastAt ? when(data.lastAt) : "—", "Updates every 5 seconds"],
  ];

  const recentList = data.recent ?? [];
  const recentTotalPages = Math.max(1, Math.ceil(recentList.length / recentPageSize));
  const safeRecentPage = Math.min(recentPage, recentTotalPages);
  const recentStartIndex = (safeRecentPage - 1) * recentPageSize;
  const pagedRecent = recentList.slice(recentStartIndex, recentStartIndex + recentPageSize);

  return (
    <>
      <div className="heading">
        <p className="muted">Every model call records its tokens. Add prices in <a href="#settings">Settings</a> to see the cost. Sensitive work uses the local model.</p>
        <div className="row">
          <label className="inline-label">Range
            <select value={days} onChange={(e) => { setDays(Number(e.target.value)); setRecentPage(1); }}>
              {RANGES.map((r) => <option key={r} value={r}>Last {r} days</option>)}
            </select>
          </label>
          <button onClick={() => void reload()}>Refresh</button>
        </div>
      </div>

      <div className="kpi-grid">
        {cards.map(([label, value, hint]) => (
          <div key={label} className="card kpi-card">
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </div>

      <section className="card usage-chart">
        <div className="card-head">
          <h3>Tokens per day</h3>
          <div className="legend"><span className="legend-in" /> Input <span className="legend-out" /> Output</div>
        </div>
        {t.total ? (
          <>
            <div className="bars" role="img" aria-label={`Token usage for the last ${data.days} days`}>
              {data.byDay.map((d) => (
                <div key={d.day} className="bar" title={`${d.day}: ${num(d.total)} tokens (${num(d.input)} in, ${num(d.output)} out), ${money(d.cost)}`}>
                  <i className="bar-in" style={{ height: `${(d.input / peak) * 100}%` }} />
                  <i className="bar-out" style={{ height: `${(d.output / peak) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="bar-axis"><span>{data.byDay[0]?.day}</span><span>{data.byDay[data.byDay.length - 1]?.day}</span></div>
          </>
        ) : <Empty title="No model calls in this range">Open a case or give an agent a task, then come back.</Empty>}
      </section>

      <div className="columns report-columns">
        <section className="card table">
          <div className="report-head"><h3>By model</h3></div>
          {data.byModel.length ? (
            <table>
              <thead><tr><th>Model</th><th>Calls</th><th>Input</th><th>Output</th><th>Cost</th></tr></thead>
              <tbody>
                {data.byModel.map((m) => (
                  <tr key={m.model}>
                    <td><strong>{m.model}</strong></td>
                    <td>{num(m.calls)}</td><td>{tokens(m.input)}</td><td>{tokens(m.output)}</td>
                    <td>{money(m.cost)} <small className="muted">{m.currency}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="report-empty">No calls yet.</p>}
        </section>

        <section className="card table">
          <div className="report-head"><h3>By agent</h3></div>
          {data.byAgent.length ? (
            <table>
              <thead><tr><th>Agent</th><th>Calls</th><th>Tokens</th><th>Cost</th></tr></thead>
              <tbody>
                {data.byAgent.map((a) => (
                  <tr key={a.agent ?? "unknown"}>
                    <td><strong>{a.title ?? a.agent ?? "Unassigned"}</strong>
                      <small>{a.department ?? "—"}{a.agent && ` · ${a.agent}`}</small></td>
                    <td>{num(a.calls)}</td><td>{tokens(a.total)}</td><td>{money(a.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="report-empty">No calls yet.</p>}
        </section>
      </div>

      <section className="card table">
        <div className="report-head"><h3>By provider</h3></div>
        {data.byProvider.length ? (
          <table>
            <thead><tr><th>Provider host</th><th>Calls</th><th>Tokens</th><th>Cost</th></tr></thead>
            <tbody>
              {data.byProvider.map((p) => (
                <tr key={p.provider}>
                  <td><strong>{p.provider === "fake" ? "Built-in fake model" : p.provider}</strong>
                    {p.provider === "fake" && <small>used until a live model is configured</small>}</td>
                  <td>{num(p.calls)}</td><td>{tokens(p.total)}</td><td>{money(p.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="report-empty">No calls yet.</p>}
      </section>

      <section className="card table">
        <div className="report-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", padding: 0 }}>
          <div>
            <h3>Recent calls</h3>
            <small className="muted">Newest first, up to 100</small>
          </div>
          <select value={recentPageSize} onChange={(e) => { setRecentPageSize(Number(e.target.value)); setRecentPage(1); }} style={{ width: "auto" }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>

        {pagedRecent.length ? (
          <>
            <table>
              <thead><tr><th>When</th><th>Agent</th><th>Model</th><th>Case</th><th>Tokens</th><th>Cost</th></tr></thead>
              <tbody>
                {pagedRecent.map((r) => (
                  <tr key={r.id}>
                    <td>{when(r.at)}</td>
                    <td><strong>{r.agent ?? "—"}</strong><small>{r.department ?? ""}</small></td>
                    <td>{r.model}<small>{r.provider}</small></td>
                    <td>{r.case_id ?? "—"}</td>
                    <td>{tokens(r.input)} + {tokens(r.output)}</td>
                    <td>{money(r.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
              <span className="muted">
                Showing {recentStartIndex + 1}–{Math.min(recentStartIndex + recentPageSize, recentList.length)} of {recentList.length} calls
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button type="button" disabled={safeRecentPage <= 1} onClick={() => setRecentPage(safeRecentPage - 1)}>« Previous</button>
                <span className="muted" style={{ padding: "0 6px" }}>Page {safeRecentPage} of {recentTotalPages}</span>
                <button type="button" disabled={safeRecentPage >= recentTotalPages} onClick={() => setRecentPage(safeRecentPage + 1)}>Next »</button>
              </div>
            </div>
          </>
        ) : <p className="report-empty">No calls yet.</p>}
      </section>
    </>
  );
}
