import { useState, type FormEvent } from "react";
import { api, type Level, type Me, type WhatsAppData } from "../api";
import type { Report } from "../App";
import { Empty, Pill, sentence, when } from "../ui";
import { useData } from "../useList";
import { TONE } from "./Dashboard";

function ConfigFlag({ ok, label }: { ok: boolean; label: string }) {
  return <Pill tone={ok ? "ok" : "idle"}>{label}: {ok ? "configured" : "not set"}</Pill>;
}

export function WhatsApp({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [data, load] = useData<WhatsAppData>("/whatsapp", report);
  const [busy, setBusy] = useState(false);
  if (!data) return <p>Loading WhatsApp…</p>;

  const st = data.status, s = data.summary;
  const ready = st.verifyTokenConfigured && st.appSecretConfigured;
  const canSimulate = me.role !== "staff";

  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setBusy(true);
    try {
      await api("/whatsapp/simulate", {
        from: values.from, name: values.name, message: values.message,
        ...(values.floor ? { floor: values.floor } : {}),
      });
      form.reset();
      await load();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="live-strip">
        <span className="live-dot" />
        <strong>WhatsApp intake is live</strong>
        <small>Refreshes every 5 seconds · incoming messages open <code>whatsapp_report</code> cases</small>
        <button type="button" onClick={() => void load()}>Refresh now</button>
      </div>

      <div className="columns whatsapp-top">
        <section className="card whatsapp-status">
          <div className="card-head">
            <h3>Meta Cloud API webhook</h3>
            <Pill tone={ready ? "ok" : "warn"}>{ready ? "Webhook ready" : "Setup needed"}</Pill>
          </div>
          <div className="endpoint-box">
            <span>Callback URL</span>
            <code>{st.webhookUrl}</code>
            <small>Verify token header is checked by Meta on <code>GET {st.webhookPath}</code>; signed messages use <code>POST {st.webhookPath}</code>.</small>
          </div>
          <div className="status-flags">
            <ConfigFlag ok={st.verifyTokenConfigured} label="Verify token" />
            <ConfigFlag ok={st.appSecretConfigured} label="App secret" />
            <ConfigFlag ok={st.accessTokenConfigured} label="Access token" />
            <ConfigFlag ok={st.phoneNumberIdConfigured} label="Phone number ID" />
          </div>
          <dl className="worker-meta whatsapp-meta">
            <div><dt>Default location</dt><dd>{st.floor}</dd></div>
            <div><dt>Environment</dt><dd>{st.environment}</dd></div>
            <div><dt>Reply approval</dt><dd>{st.replyNeedsApproval ? "Human approval required" : "Automatic"}</dd></div>
            <div><dt>Phone number ID</dt><dd>{st.phoneNumberId ?? "—"}</dd></div>
          </dl>
          <p className="hint">Flow: client WhatsApp message → webhook creates a case → <strong>WhatsApp intake agent</strong> classifies it → <strong>Social reply agent</strong> drafts an acknowledgment → approval → <code>send_whatsapp</code> sends the reply.</p>
        </section>

        <section className="card">
          <div className="card-head"><h3>Realtime report status</h3><span className="muted">Scoped to your access</span></div>
          <div className="whatsapp-kpis">
            <div><span>Reports received</span><strong>{s.total}</strong></div>
            <div><span>Queued</span><strong>{s.queued}</strong></div>
            <div><span>Running</span><strong>{s.running}</strong></div>
            <div><span>Done</span><strong>{s.done}</strong></div>
            <div><span>Waiting approval</span><strong>{s.waitingApproval}</strong></div>
            <div><span>Replies sent</span><strong>{s.repliesSent}</strong></div>
            <div><span>Problems / failed</span><strong>{s.problems}</strong></div>
          </div>
          {canSimulate && (
            <form className="simulate-form" onSubmit={simulate}>
              <h4>Simulate an incoming WhatsApp report</h4>
              <div className="pair">
                <label>From phone<input name="from" placeholder="+60123456789" required minLength={5} maxLength={30} /></label>
                <label>Sender name<input name="name" placeholder="Client name" maxLength={80} /></label>
              </div>
              <label>Message<textarea name="message" rows={2} placeholder="My invoice is wrong / I need help with…" required maxLength={4000} /></label>
              {me.floor === "*" && levels && (
                <label>Location
                  <select name="floor" defaultValue={st.floor}>
                    {levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
                  </select>
                </label>
              )}
              <button type="submit" className="primary" disabled={busy}>{busy ? "Sending…" : "Simulate report"}</button>
              <p className="hint">Creates a real queued case and message row, just like Meta's webhook would. A worker will pick it up.</p>
            </form>
          )}
        </section>
      </div>

      <div className="kpi-grid whatsapp-summary">
        <div className="card kpi-card in"><span>Reports received</span><strong>{s.total}</strong><small>WhatsApp → cases</small></div>
        <div className="card kpi-card warn"><span>Waiting for approval</span><strong>{s.waitingApproval}</strong><small>replies + classifications</small></div>
        <div className="card kpi-card in"><span>Replies sent</span><strong>{s.repliesSent}</strong><small>approved <code>send_whatsapp</code></small></div>
        <div className="card kpi-card out"><span>Problems</span><strong>{s.problems + s.failed}</strong><small>blocked / failed actions</small></div>
      </div>

      <section className="card table">
        <div className="report-head"><h3>Incoming WhatsApp reports</h3><span className="muted">{data.messages.length} recent</span></div>
        {data.messages.length ? (
          <table>
            <thead><tr><th>Received</th><th>Sender</th><th>Message</th><th>Case</th><th>Location</th></tr></thead>
            <tbody>
              {data.messages.map((m) => (
                <tr key={m.messageId}>
                  <td>{when(m.at)}</td>
                  <td><strong>{m.name || m.from}</strong><small>{m.from}</small></td>
                  <td className="message-cell">{m.body}</td>
                  <td>{m.caseId ? <><strong>Case #{m.caseId}</strong><small><Pill tone={TONE[m.caseStatus ?? ""] ?? "idle"}>{sentence(m.caseStatus ?? "unknown")}</Pill></small></> : "—"}</td>
                  <td>{m.floor ? sentence(m.floor) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No WhatsApp reports yet">Incoming webhook messages appear here. Use the simulator above to test the flow locally.</Empty>}
      </section>

      <section className="card table">
        <div className="report-head"><h3>Agent work on WhatsApp cases</h3><span className="muted">{data.actions.length} recent actions</span></div>
        {data.actions.length ? (
          <table>
            <thead><tr><th>Case</th><th>Agent</th><th>Action</th><th>Status</th><th>Draft / recipient</th><th>Updated</th></tr></thead>
            <tbody>
              {data.actions.map((a) => (
                <tr key={a.id}>
                  <td><strong>Case #{a.caseId}</strong></td>
                  <td>{sentence(a.agent)}</td>
                  <td>{sentence(a.kind)}</td>
                  <td><Pill tone={TONE[a.status] ?? "idle"}>{sentence(a.status)}</Pill>{a.note && <small>{a.note}</small>}</td>
                  <td className="message-cell">{a.preview}{a.to && <small>To: {a.to}</small>}</td>
                  <td>{when(a.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty title="No WhatsApp agent work yet" />}
      </section>
    </>
  );
}
