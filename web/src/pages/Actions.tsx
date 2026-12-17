import { useState } from "react";
import { api, type Action, type Level, type Me } from "../api";
import type { Report } from "../App";
import { Empty, kindName, Modal, Pill, sentence } from "../ui";
import { useList } from "../useList";
import { TONE } from "./Dashboard";

export function Actions({ view, me, levels, report }: { view: "pending" | "problems"; me: Me; levels?: Level[]; report: Report }) {
  const [actions, load] = useList<Action>(`/actions?view=${view}`, report);
  const [layout, setLayout] = useState<"grid" | "list">("grid");

  if (!actions) return <p>Loading…</p>;
  if (!actions.length) return <Empty title={view === "pending" ? "Nothing is waiting for approval" : "No problems"} />;

  return (
    <>
      <div className="heading" style={{ marginBottom: 16 }}>
        <p className="muted">
          {view === "pending"
            ? "Review agent outputs and draft messages before they are executed or sent."
            : "Review blocked, failed or uncertain actions that need attention or dismissal."}
        </p>
        <div className="view-toggle" role="tablist" aria-label="Layout toggle">
          <button type="button" role="tab" aria-selected={layout === "grid"} className={layout === "grid" ? "primary" : ""} onClick={() => setLayout("grid")}>Grid view</button>
          <button type="button" role="tab" aria-selected={layout === "list"} className={layout === "list" ? "primary" : ""} onClick={() => setLayout("list")}>List view</button>
        </div>
      </div>
      <div className={`actions-container ${layout}`}>
        {actions.map((a) => (
          <Card key={a.id} action={a} level={levels?.find((l) => l.code === a.floor)?.name ?? "All levels"} canAct={me.role !== "staff"} done={load} report={report} />
        ))}
      </div>
    </>
  );
}

function Card({ action, level, canAct, done, report }: { action: Action; level: string; canAct: boolean; done: () => void; report: Report }) {
  const { payload, id } = action;
  const [body, setBody] = useState(payload.body ?? "");
  const [busy, setBusy] = useState(false);
  const [rejectModal, setRejectModal] = useState(false);
  const [dismissModal, setDismissModal] = useState(false);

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
    <>
      <article className="card action-card">
        <div className="heading">
          <div>
            <h3>{kindName(action.kind)}</h3>
            <small>Case #{action.case_id} · {action.agent} agent · {level}</small>
          </div>
          <Pill tone={TONE[action.status] ?? "bad"}>{sentence(action.status)}</Pill>
        </div>
        {action.note && <p className="error-note">{action.note}</p>}
        <dl className="action-dl">
          {(["to", "subject", "vendor", "invoice_no", "po", "amount"] as const).map((key) =>
            payload[key] !== undefined && (
              <div key={key}>
                <dt>{key === "po" ? "PO" : sentence(key)}</dt>
                <dd>{String(payload[key] ?? "missing")}</dd>
              </div>
            ))}
        </dl>
        {payload.body !== undefined && (
          <label className="action-body-label">Draft content
            <textarea aria-label="Text" rows={5} value={body} readOnly={!canAct || action.status !== "pending"} onChange={(e) => setBody(e.target.value)} />
          </label>
        )}
        {canAct && action.status === "pending" && (
          <div className="row action-footer-row">
            <button disabled={busy} className="primary" onClick={() => send("approve", payload.body === undefined ? {} : { body })}>Approve</button>
            <button disabled={busy} className="danger outline" onClick={() => setRejectModal(true)}>Reject…</button>
          </div>
        )}
        {canAct && ["blocked", "failed", "unknown"].includes(action.status) && (
          <div className="row action-footer-row">
            {(action.status === "failed" || action.status === "unknown") && (
              <button disabled={busy} className="primary" onClick={() => {
                if (window.confirm("Check the target system first. Send again?")) void send("retry");
              }}>Retry</button>
            )}
            <button disabled={busy} className="danger outline" onClick={() => setDismissModal(true)}>Dismiss…</button>
          </div>
        )}
      </article>

      {rejectModal && (
        <Modal title={`Reject action #${id}`} submit="Confirm rejection" onClose={() => setRejectModal(false)}
          onSubmit={async (formData) => {
            const reason = String(formData.get("reason") ?? "").trim();
            if (!reason) throw new Error("Please provide a reason for rejection.");
            await send("reject", { reason });
            setRejectModal(false);
          }}>
          <p className="hint">State clearly why this action is being rejected so the agent logs and department manager can review it.</p>
          <label>Reason for rejection
            <textarea name="reason" rows={4} maxLength={500} required autoFocus placeholder="e.g. Recipient email is incorrect or amount exceeds quarterly budget." />
          </label>
        </Modal>
      )}

      {dismissModal && (
        <Modal title={`Dismiss problem #${id}`} submit="Dismiss problem" onClose={() => setDismissModal(false)}
          onSubmit={async (formData) => {
            const reason = String(formData.get("reason") ?? "").trim();
            if (!reason) throw new Error("Please provide a reason for dismissal.");
            await send("dismiss", { reason });
            setDismissModal(false);
          }}>
          <p className="hint">Dismissing a blocked or failed action acknowledges the problem and removes it from the active problem queue.</p>
          <label>Reason for dismissal
            <textarea name="reason" rows={4} maxLength={500} required autoFocus placeholder="e.g. Corrected externally or duplicate entry superseded." />
          </label>
        </Modal>
      )}
    </>
  );
}
