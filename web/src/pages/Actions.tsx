import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Action, type Level, type Me } from "../api";
import type { Report } from "../App";
import { Empty, kindName, Modal, Pill, sentence } from "../ui";
import { useList } from "../useList";
import { TONE } from "./Dashboard";

/** Actions that move money, change bank details or destroy data always get an extra confirmation step. */
const HIGH_RISK = new Set(["payment", "bank_change", "delete"]);
/** Actions that leave the office once approved. */
const EXTERNAL = new Set(["send_email", "send_whatsapp", "send_telegram", "send_discord", "post_threads", "send_social"]);
const risk = (kind: string): "high" | "external" | "low" => (HIGH_RISK.has(kind) ? "high" : EXTERNAL.has(kind) ? "external" : "low");
const RISK_LABEL = { high: "High risk", external: "Goes outside", low: "Internal" } as const;
const RISK_TONE = { high: "bad", external: "warn", low: "ok" } as const;
const RISK_ORDER = { high: 0, external: 1, low: 2 } as const;

type Toast = { id: number; text: string; tone: "ok" | "bad" };
type Sort = "risk" | "newest" | "oldest";

/** Smoothly counts a number up or down so stat tiles feel alive. */
function useCountUp(target: number, ms = 600) {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setValue(target); from.current = target; return; }
    const start = performance.now(), begin = from.current;
    let raf = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / ms);
      const v = Math.round(begin + (target - begin) * (1 - (1 - t) ** 3));
      setValue(v); from.current = v;
      if (t < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  const shown = useCountUp(value);
  return <div className={`appr-stat ${tone ?? ""}`}><strong>{shown}</strong><span>{label}</span></div>;
}

export function Actions({ view, me, levels, report }: { view: "pending" | "problems"; me: Me; levels?: Level[]; report: Report }) {
  const [actions, load] = useList<Action>(`/actions?view=${view}`, report);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("risk");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [leaving, setLeaving] = useState<Set<number>>(new Set());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const canAct = me.role !== "staff";

  function notify(text: string, tone: Toast["tone"] = "ok") {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
  }

  /** Plays the exit animation, then refreshes the list so the card is really gone. */
  function finish(ids: number[]) {
    setLeaving((s) => new Set([...s, ...ids]));
    setSelected((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n; });
    setTimeout(() => {
      load();
      setLeaving((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n; });
    }, 380);
  }

  const kinds = useMemo(() => {
    const counts = new Map<string, number>();
    (actions ?? []).forEach((a) => counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [actions]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (actions ?? []).filter((a) =>
      (kind === "all" || a.kind === kind) &&
      (!q || [kindName(a.kind), a.agent, a.note, a.payload.to, a.payload.subject, a.payload.vendor, a.payload.invoice_no, a.payload.po, `#${a.case_id}`]
        .some((v) => String(v ?? "").toLowerCase().includes(q))));
    return list.sort((a, b) =>
      sort === "risk" ? RISK_ORDER[risk(a.kind)] - RISK_ORDER[risk(b.kind)] || b.id - a.id : sort === "newest" ? b.id - a.id : a.id - b.id);
  }, [actions, kind, query, sort]);

  if (!actions) return <div className="actions-container grid" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="card action-card skeleton" style={{ animationDelay: `${i * 90}ms` }} />)}</div>;
  if (!actions.length) return (
    <div className="all-clear">
      <svg viewBox="0 0 52 52" width="64" height="64" aria-hidden="true"><circle className="ac-ring" cx="26" cy="26" r="23" fill="none" strokeWidth="3" /><path className="ac-tick" d="M15 27l8 8 14-16" fill="none" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <Empty title={view === "pending" ? "All caught up — nothing is waiting for approval" : "No problems"}>
        {view === "pending" ? "New agent drafts and requests will appear here the moment they need a decision." : "Blocked or failed actions will show up here."}
      </Empty>
    </div>
  );

  const high = actions.filter((a) => risk(a.kind) === "high").length;
  const outside = actions.filter((a) => risk(a.kind) === "external").length;
  const selectable = visible.filter((a) => view === "pending" && a.status === "pending" && risk(a.kind) !== "high");
  const chosen = selectable.filter((a) => selected.has(a.id));
  const allChosen = selectable.length > 0 && chosen.length === selectable.length;

  async function approveSelected() {
    setBulkBusy(true);
    const ok: number[] = [];
    let failed = 0;
    for (const a of chosen) {
      try { await api(`/actions/${a.id}/approve`, a.payload.body === undefined ? {} : { body: a.payload.body }); ok.push(a.id); }
      catch { failed++; }
    }
    setBulkBusy(false);
    if (ok.length) { finish(ok); notify(`${ok.length} ${ok.length === 1 ? "action" : "actions"} approved`); }
    if (failed) notify(`${failed} could not be approved — open them to see why`, "bad");
  }

  return (
    <>
      <div className="appr-stats">
        <Stat label={view === "pending" ? "Waiting for you" : "Need attention"} value={actions.length} tone="accent" />
        <Stat label="High risk" value={high} tone={high ? "bad" : ""} />
        <Stat label="Going outside the office" value={outside} tone={outside ? "warn" : ""} />
        <Stat label="Showing now" value={visible.length} />
      </div>

      <div className="heading" style={{ marginBottom: 12 }}>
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

      <div className="appr-toolbar">
        <input type="search" aria-label="Search approvals" placeholder="Search by agent, recipient, vendor, case…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="risk">Riskiest first</option>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </div>
      <div className="appr-chips" role="group" aria-label="Filter by type">
        <button type="button" className={`chip ${kind === "all" ? "on" : ""}`} onClick={() => setKind("all")}>All <b>{actions.length}</b></button>
        {kinds.map(([k, n]) => (
          <button type="button" key={k} className={`chip ${kind === k ? "on" : ""}`} onClick={() => setKind(k)}>{kindName(k)} <b>{n}</b></button>
        ))}
      </div>

      {canAct && selectable.length > 1 && (
        <div className={`bulk-bar ${chosen.length ? "active" : ""}`}>
          <label><input type="checkbox" checked={allChosen} onChange={() => setSelected(allChosen ? new Set() : new Set(selectable.map((a) => a.id)))} /> Select all low-risk ({selectable.length})</label>
          {chosen.length > 0 && (
            <button className="primary" disabled={bulkBusy} onClick={() => void approveSelected()}>{bulkBusy ? "Approving…" : `Approve ${chosen.length} selected`}</button>
          )}
        </div>
      )}

      {!visible.length ? <Empty title="Nothing matches">Try clearing the search or choosing a different type.</Empty> : (
        <div className={`actions-container ${layout}`}>
          {visible.map((a, i) => (
            <Card key={a.id} index={i} action={a} leaving={leaving.has(a.id)} level={levels?.find((l) => l.code === a.floor)?.name ?? "All levels"}
              canAct={canAct} selectable={canAct && selectable.includes(a)} selected={selected.has(a.id)}
              onSelect={(on) => setSelected((s) => { const n = new Set(s); on ? n.add(a.id) : n.delete(a.id); return n; })}
              onDone={(msg) => { finish([a.id]); notify(msg); }} report={report} />
          ))}
        </div>
      )}

      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}><span aria-hidden="true">{t.tone === "ok" ? "✓" : "!"}</span>{t.text}</div>)}
      </div>
    </>
  );
}

function Card({ action, level, canAct, index, leaving, selectable, selected, onSelect, onDone, report }: {
  action: Action; level: string; canAct: boolean; index: number; leaving: boolean; selectable: boolean; selected: boolean;
  onSelect: (on: boolean) => void; onDone: (message: string) => void; report: Report;
}) {
  const { payload, id } = action;
  const original = payload.body ?? "";
  const [body, setBody] = useState(original);
  const [busy, setBusy] = useState(false);
  const [rejectModal, setRejectModal] = useState(false);
  const [dismissModal, setDismissModal] = useState(false);
  const [confirmModal, setConfirmModal] = useState(false);
  const level_ = risk(action.kind);
  const edited = body !== original;

  async function send(verb: "approve" | "reject" | "retry" | "dismiss", data: object = {}) {
    setBusy(true);
    try {
      await api(`/actions/${id}/${verb}`, data);
      const past = { approve: "approved", reject: "rejected", retry: "sent again", dismiss: "dismissed" }[verb];
      onDone(`${kindName(action.kind)} #${id} ${past}`);
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }

  const approve = () => send("approve", payload.body === undefined ? {} : { body });

  return (
    <>
      <article className={`card action-card risk-${level_} ${leaving ? "leaving" : "entering"} ${selected ? "is-selected" : ""}`} style={{ animationDelay: leaving ? "0ms" : `${Math.min(index, 10) * 50}ms` }}>
        <div className="heading">
          <div className="action-title">
            {selectable && <input type="checkbox" className="action-check" aria-label={`Select action ${id}`} checked={selected} onChange={(e) => onSelect(e.target.checked)} />}
            <div>
              <h3>{kindName(action.kind)}</h3>
              <small>Case #{action.case_id} · {action.agent} agent · {level}</small>
            </div>
          </div>
          <div className="action-pills">
            <Pill tone={RISK_TONE[level_]}>{RISK_LABEL[level_]}</Pill>
            <Pill tone={TONE[action.status] ?? "bad"}>{sentence(action.status)}</Pill>
          </div>
        </div>
        {action.note && <p className="error-note">{action.note}</p>}
        <dl className="action-dl">
          {(["to", "subject", "vendor", "invoice_no", "po", "amount"] as const).map((key) =>
            payload[key] !== undefined && (
              <div key={key}>
                <dt>{key === "po" ? "PO" : sentence(key)}</dt>
                <dd className={key === "amount" ? "amount" : ""}>{key === "amount" && typeof payload[key] === "number" ? (payload[key] as number).toLocaleString(undefined, { minimumFractionDigits: 2 }) : String(payload[key] ?? "missing")}</dd>
              </div>
            ))}
        </dl>
        {payload.body !== undefined && (
          <label className="action-body-label">
            <span className="body-head">Draft content
              {canAct && action.status === "pending" && (
                <span className="body-meta">
                  {edited && <><em className="edited">Edited</em><button type="button" className="link-btn" onClick={() => setBody(original)}>Reset</button></>}
                  <span>{body.length} chars</span>
                </span>
              )}
            </span>
            <textarea aria-label="Text" rows={5} value={body} readOnly={!canAct || action.status !== "pending"} onChange={(e) => setBody(e.target.value)} />
          </label>
        )}
        {canAct && action.status === "pending" && (
          <div className="row action-footer-row">
            {level_ === "high" && <small className="footer-note">Needs a second confirmation</small>}
            <button disabled={busy} className="primary approve-btn" onClick={() => (level_ === "high" ? setConfirmModal(true) : void approve())}>{busy ? "Working…" : edited ? "Approve with edits" : "Approve"}</button>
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

      {confirmModal && (
        <Modal title={`Confirm ${kindName(action.kind).toLowerCase()}`} submit="Yes, approve" onClose={() => setConfirmModal(false)}
          onSubmit={async (formData) => {
            if (formData.get("sure") !== "on") throw new Error("Tick the box to confirm you have checked the details.");
            await approve();
            setConfirmModal(false);
          }}>
          <div className="confirm-risk">
            <strong>This is a high-risk action and cannot be undone.</strong>
            <dl className="action-dl">
              {(["to", "vendor", "invoice_no", "po", "amount"] as const).map((key) => payload[key] !== undefined && (
                <div key={key}><dt>{key === "po" ? "PO" : sentence(key)}</dt><dd>{String(payload[key])}</dd></div>
              ))}
            </dl>
          </div>
          <label className="check-line"><input type="checkbox" name="sure" /> I have checked the recipient and amount.</label>
        </Modal>
      )}

      {rejectModal && (
        <Modal title={`Reject action #${id}`} submit="Confirm rejection" onClose={() => setRejectModal(false)}
          onSubmit={async (formData) => {
            const reason = String(formData.get("reason") ?? "").trim();
            if (!reason) throw new Error("Please provide a reason for rejection.");
            await send("reject", { reason });
            setRejectModal(false);
          }}>
          <p className="hint">State clearly why this action is being rejected so the agent logs and department manager can review it.</p>
          <div className="quick-reasons">
            {["Wrong recipient", "Amount incorrect", "Needs more detail", "Duplicate"].map((r) => (
              <button type="button" key={r} className="chip" onClick={(e) => {
                const ta = e.currentTarget.closest("form")?.querySelector("textarea");
                if (ta) { ta.value = ta.value ? `${ta.value.trim()} ${r}.` : `${r}.`; ta.focus(); }
              }}>{r}</button>
            ))}
          </div>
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
