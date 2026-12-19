import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

export const words = (value: string) => value.replaceAll("_", " ");
export const sentence = (value: string) => words(value).replace(/^./, (c) => c.toUpperCase());
/** The server stores UTC without a time zone mark. */
export const when = (at: string) => new Date(at.includes("T") ? at : `${at.replace(" ", "T")}Z`).toLocaleString();

export const KIND_NAMES: Record<string, string> = {
  draft_email: "Draft an email", draft_document: "Draft a document", draft_invite: "Draft a meeting invite",
  file_document: "File a document", create_task: "Create a task list", update_crm: "Update the CRM",
  send_email: "Send an email", send_whatsapp: "Send a WhatsApp message", send_telegram: "Send a Telegram message",
  send_discord: "Send a Discord message", post_threads: "Post to Threads", send_social: "Publish to a social channel", post_entry: "Post an accounting entry", payment: "Make a payment",
  bank_change: "Change bank details", delete: "Delete records",
};
export const kindName = (kind: string) => KIND_NAMES[kind] ?? sentence(kind);
export const KIND_HINTS: Record<string, string> = {
  draft_email: "Write an email draft for a person to review.",
  draft_document: "Prepare a document, summary or post draft.",
  draft_invite: "Propose a meeting invite and time.",
  file_document: "Store and organise a document in the office.",
  create_task: "Break work into assigned tasks.",
  update_crm: "Add or update contact and deal notes.",
  send_email: "Send email after approval.",
  send_whatsapp: "Reply on WhatsApp after approval.",
  send_telegram: "Send a Telegram message after approval.",
  send_discord: "Send a Discord message after approval.",
  post_threads: "Publish a Threads post after approval.",
  send_social: "Publish to any configured social channel after approval.",
  post_entry: "Post an accounting entry after review.",
  payment: "Prepare a payment, always needing approval.",
  bank_change: "Change bank details, always needing approval.",
  delete: "Delete records, always needing approval.",
};

/** Live state labels for background worker nodes. */
export const WORKER_STATES: Record<string, { label: string; tone: string }> = {
  running: { label: "Running", tone: "ok" },
  evaluating: { label: "Evaluating", tone: "info" },
  waiting: { label: "Waiting", tone: "idle" },
  on_hold: { label: "On hold", tone: "warn" },
  inactive: { label: "Inactive", tone: "bad" },
};

/** A stable colour per department, so the same team looks the same on every level. */
const HUES: Record<string, number> = { admin: 222, finance: 158, sales: 28 };
export const hue = (key: string) => HUES[key] ?? [...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 280);

export const Pill = ({ tone = "idle", children }: { tone?: string; children: ReactNode }) => <span className={`pill ${tone}`}>{children}</span>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) =>
  <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>;

export function Modal({ title, onClose, onSubmit, submit = "Save", children }: {
  title: string; onClose: () => void; onSubmit: (data: FormData) => Promise<unknown>; submit?: string; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try { await onSubmit(new FormData(event.currentTarget)); onClose(); }
    catch (e) { setError(sentence((e as Error).message)); setBusy(false); }
  }
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <form onSubmit={send}>
        <h2>{title}</h2>
        {children}
        {error && <p role="alert" className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{submit}</button>
        </div>
      </form>
    </dialog>
  );
}
