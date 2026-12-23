import { useState } from "react";
import type { MoneyFlow } from "../api";
import type { Report } from "../App";
import { Empty, Pill, sentence, when } from "../ui";
import { useData } from "../useList";

export const usd = (value: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);

const TONE: Record<string, string> = {
  approved: "info", running: "info", pending: "warn", done: "ok",
  blocked: "bad", failed: "bad", unknown: "bad", rejected: "bad",
};

export function MoneyTrend({ data }: { data: MoneyFlow }) {
  const max = Math.max(1, ...data.trend.flatMap((d) => [d.inflow, d.outflow]));
  return (
    <div className="trend-chart" role="img" aria-label="Money flow over the last 7 days">
      {data.trend.map((d) => (
        <div key={d.date} className="trend-day" title={`${d.date} · In ${usd(d.inflow)} · Out ${usd(d.outflow)}`}>
          <div className="trend-bars">
            <i className="inbar" style={{ height: `${(d.inflow / max) * 100}%` }} />
            <i className="outbar" style={{ height: `${(d.outflow / max) * 100}%` }} />
          </div>
          <small>{new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</small>
        </div>
      ))}
    </div>
  );
}

export function Accounting({ report }: { report: Report }) {
  const [data] = useData<MoneyFlow>("/accounting", report);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  if (!data) return <p>Loading accounting…</p>;
  const totalIn = data.inflow + data.pendingIn;
  const totalOut = data.outflow + data.pendingOut;
  const scale = Math.max(1, totalIn, totalOut);

  const movements = data.movements ?? [];
  const totalPages = Math.max(1, Math.ceil(movements.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * pageSize;
  const pagedMovements = movements.slice(startIndex, startIndex + pageSize);

  return (
    <>
      <div className="kpi-grid">
        <div className="card kpi-card in"><span>Money in</span><strong>{usd(data.inflow)}</strong><small>Income is not recorded yet</small></div>
        <div className="card kpi-card out"><span>Money out</span><strong>{usd(data.outflow)}</strong><small>{data.outflowCount} supplier invoice{data.outflowCount === 1 ? "" : "s"} and payment{data.outflowCount === 1 ? "" : "s"}</small></div>
        <div className={`card kpi-card ${data.netFlow >= 0 ? "in" : "out"}`}><span>Net cash flow</span><strong>{usd(data.netFlow)}</strong><small>In minus out</small></div>
        <div className="card kpi-card warn"><span>Pending approvals</span><strong>{usd(data.pendingTotal)}</strong><small>{usd(data.pendingIn)} in · {usd(data.pendingOut)} out</small></div>
      </div>

      <div className="columns accounting-grid">
        <section className="card">
          <div className="report-head"><h3>Current $ flow</h3></div>
          <div className="flow-row">
            <span className="flow-label">Inflow</span>
            <div className="flow-track"><i className="flow-in" style={{ width: `${(totalIn / scale) * 100}%` }} /></div>
            <strong>{usd(totalIn)}</strong>
          </div>
          <div className="flow-row">
            <span className="flow-label">Outflow</span>
            <div className="flow-track"><i className="flow-out" style={{ width: `${(totalOut / scale) * 100}%` }} /></div>
            <strong>{usd(totalOut)}</strong>
          </div>
          <dl className="flow-facts">
            <div><dt>Posted money in</dt><dd>{usd(data.inflow)}</dd></div>
            <div><dt>Invoices and payments committed</dt><dd>{usd(data.outflow)}</dd></div>
            <div><dt>Awaiting approval</dt><dd>{usd(data.pendingTotal)}</dd></div>
            <div><dt>Blocked / failed value</dt><dd>{usd(data.problemsAmount)}</dd></div>
            <div><dt>Open purchase orders</dt><dd>{usd(data.openPoAmount)} ({data.openPoCount})</dd></div>
          </dl>
        </section>

        <section className="card">
          <div className="report-head"><h3>7-day cash flow</h3><span className="legend"><i className="inbar" /> In <i className="outbar" /> Out</span></div>
          <MoneyTrend data={data} />
        </section>
      </div>

      <section className="card table" style={{ padding: "16px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h3>Recent money movements</h3>
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} style={{ width: "auto" }}>
            <option value={10}>10 per page</option>
            <option value={25}>25 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>

        {pagedMovements.length ? (
          <>
            <table>
              <thead><tr><th>Direction</th><th>Reference</th><th>Counterparty</th><th>Type</th><th>Status</th><th>Time</th><th className="end">Amount</th></tr></thead>
              <tbody>
                {pagedMovements.map((m) => (
                  <tr key={m.id}>
                    <td><Pill tone={m.direction === "in" ? "ok" : "warn"}>{m.direction === "in" ? "IN" : "OUT"}</Pill></td>
                    <td><strong>{m.reference}</strong><small>Case {m.case_id} · {m.agent}</small></td>
                    <td>{m.counterparty}</td>
                    <td>{sentence(m.kind)}</td>
                    <td><Pill tone={TONE[m.status]}>{sentence(m.status)}</Pill></td>
                    <td>{when(m.at)}</td>
                    <td className={`end ${m.direction === "in" ? "amount-in" : "amount-out"}`}>{m.direction === "in" ? "+" : "−"}{usd(m.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
              <span className="muted">
                Showing {startIndex + 1}–{Math.min(startIndex + pageSize, movements.length)} of {movements.length} movements
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>« Previous</button>
                <span className="muted" style={{ padding: "0 6px" }}>Page {safePage} of {totalPages}</span>
                <button type="button" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>Next »</button>
              </div>
            </div>
          </>
        ) : <Empty title="No money movements yet">Approve an invoice entry or payment to see it here.</Empty>}
      </section>
    </>
  );
}
