import { useState } from "react";
import { api, type Action, type Level, type Me } from "../api";
import type { Report } from "../App";
import { Empty, kindName, Pill, sentence } from "../ui";
import { useList } from "../useList";
import { TONE } from "./Dashboard";

export function Actions({ view, me, levels, report }: { view: "pending" | "problems"; me: Me; levels?: Level[]; report: Report }) {
  const [actions, load] = useList<Action>(`/actions?view=${view}`, report);
  if (!actions) return <p>Loading…</p>;
  if (!actions.length) return <Empty title={view === "pending" ? "Nothing is waiting for approval" : "No problems"} />;
  return <>{actions.map((a) => <Card key={a.id} action={a} level={levels?.find((l) => l.code === a.floor)?.name ?? "All levels"} canAct={me.role !== "staff"} done={load} report={report} />)}</>;
}

function Card({ action, level, canAct, done, report }: { action: Action; level: string; canAct: boolean; done: () => void; report: Report }) {
  const { payload, id } = action;
  const [body, setBody] = useState(payload.body ?? "");
  const [busy, setBusy] = useState(false);

  async function send(verb: "approve" | "reject" | "retry" | "dismiss", data: object = {}) {
    setBusy(true);
    try {
      await api(`/actions/${id}/${verb}`, data);
      done();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card action">
      <div className="heading">
        <div>
          <h3>{kindName(action.kind)}</h3>
          <small>Case {action.case_id}, {action.agent} agent, {level}</small>
        </div>
        <Pill tone={TONE[action.status] ?? "bad"}>{sentence(action.status)}</Pill>
      </div>
      {action.note && <p className="error">{action.note}</p>}
      <dl>
        {(["to", "subject", "vendor", "invoice_no", "po", "amount"] as const).map((key) =>
          payload[key] !== undefined && <div key={key}><dt>{key === "po" ? "PO" : sentence(key)}</dt><dd>{String(payload[key] ?? "missing")}</dd></div>)}
      </dl>
      {payload.body !== undefined && (
        <textarea aria-label="Text" rows={6} value={body} readOnly={!canAct || action.status !== "pending"} onChange={(e) => setBody(e.target.value)} />
      )}
      {canAct && action.status === "pending" && (
        <div className="row">
          <button disabled={busy} className="primary" onClick={() => send("approve", payload.body === undefined ? {} : { body })}>Approve</button>
          <button disabled={busy} className="danger" onClick={() => {
            const reason = window.prompt("Why reject it?");
            if (reason?.trim()) void send("reject", { reason });
          }}>Reject</button>
        </div>
      )}
      {canAct && ["blocked", "failed", "unknown"].includes(action.status) && (
        <div className="row">
          {(action.status === "failed" || action.status === "unknown") && (
            <button disabled={busy} onClick={() => {
              if (window.confirm("Check the target system first. Send again?")) void send("retry");
            }}>Retry</button>
          )}
          <button disabled={busy} className="danger" onClick={() => {
            const reason = window.prompt("Why dismiss this problem? It will not be sent or approved.");
            if (reason?.trim()) void send("dismiss", { reason });
          }}>Dismiss</button>
        </div>
      )}
    </article>
  );
}
