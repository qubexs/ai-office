import { useState, type FormEvent } from "react";
import { api, type AdminChannel, type Level, type Me, type WhatsAppData } from "../api";
import type { Report } from "../App";
import { Empty, Modal, Pill, sentence, when } from "../ui";
import { useData, useList } from "../useList";
import { TONE } from "./Dashboard";

function ConfigFlag({ ok, label }: { ok: boolean; label: string }) {
  return <Pill tone={ok ? "ok" : "idle"}>{label}: {ok ? "configured" : "not set"}</Pill>;
}

export function WhatsApp({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [data, load] = useData<WhatsAppData>("/whatsapp", report);
  const [channels, reloadChannels] = useList<AdminChannel>("/social-channels", report);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("whatsapp");
  const [addingChannel, setAddingChannel] = useState(false);
  const [tested, setTested] = useState<Record<number, { ok: boolean; text: string }>>({});

  if (!data) return <p>Loading social media…</p>;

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

  async function testChannel(c: AdminChannel) {
    setTested((t) => ({ ...t, [c.id]: { ok: true, text: "Testing…" } }));
    try {
      const res = await api<{ ok: boolean; note?: string; error?: string }>(`/social-channels/${c.id}/test`, {});
      setTested((t) => ({ ...t, [c.id]: { ok: res.ok, text: res.note || res.error || "Done" } }));
    } catch (e) {
      setTested((t) => ({ ...t, [c.id]: { ok: false, text: (e as Error).message } }));
    }
  }

  const list = channels ?? [];

  return (
    <>
      <div className="live-strip">
        <span className="live-dot" />
        <strong>Social media relationship hub is live</strong>
        <small>Refreshes every 5 seconds · unified operations across WhatsApp, Telegram, Threads and all custom channels</small>
        <button type="button" onClick={() => void load()}>Refresh now</button>
      </div>

      <div className="auth-tabs" role="tablist" style={{ margin: "16px 0", maxWidth: "860px", gridTemplateColumns: `repeat(${4 + list.length}, 1px minmax(0, 1fr))` }}>
        <button type="button" role="tab" aria-selected={activeTab === "whatsapp"} className={activeTab === "whatsapp" ? "on" : ""} onClick={() => setActiveTab("whatsapp")}>WhatsApp</button>
        <button type="button" role="tab" aria-selected={activeTab === "telegram"} className={activeTab === "telegram" ? "on" : ""} onClick={() => setActiveTab("telegram")}>Telegram</button>
        <button type="button" role="tab" aria-selected={activeTab === "threads"} className={activeTab === "threads" ? "on" : ""} onClick={() => setActiveTab("threads")}>Threads</button>
        {list.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={activeTab === c.key} className={activeTab === c.key ? "on" : ""} onClick={() => setActiveTab(c.key)}>{c.label}</button>
        ))}
        <button type="button" className="primary" style={{ padding: "0.3rem 0.6rem", fontSize: "0.82rem" }} onClick={() => setAddingChannel(true)}>+ Add Medium</button>
      </div>

      {activeTab === "whatsapp" && (
        <>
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
              <p className="hint">Flow: client message → webhook creates a case → <strong>WhatsApp intake agent</strong> classifies it → <strong>Social reply agent</strong> drafts an acknowledgment → approval → <code>send_whatsapp</code> sends the reply.</p>
            </section>

            <section className="card">
              <div className="card-head"><h3>Realtime WhatsApp report status</h3><span className="muted">Scoped to your access</span></div>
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
                </form>
              )}
            </section>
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
        </>
      )}

      {activeTab === "telegram" && (
        <section className="card">
          <div className="card-head">
            <h3>Telegram media relationship</h3>
            <Pill tone="info">Bot API connected</Pill>
          </div>
          <p className="hint">Monitor Telegram channels and groups, build media contacts and send approved updates through your bot.</p>
          <div className="status-line" style={{ margin: "14px 0" }}>
            <span>Telegram Bot Token</span>
            <strong>Configured via <code>TELEGRAM_BOT_TOKEN</code></strong>
            <small>Allows <code>send_telegram</code> tasks with chat ids or <code>@channels</code></small>
          </div>
          <p className="hint">To assign work, go to <strong>Building</strong>, open a project, and add a task with type <strong>Send a Telegram message</strong> assigned to your hired Telegram media agent.</p>
        </section>
      )}

      {activeTab === "threads" && (
        <section className="card">
          <div className="card-head">
            <h3>Threads media relationship</h3>
            <Pill tone="info">Threads API connected</Pill>
          </div>
          <p className="hint">Engage media accounts on Threads, draft media posts and publish approved updates automatically.</p>
          <div className="status-line" style={{ margin: "14px 0" }}>
            <span>Threads User ID & Access Token</span>
            <strong>Configured via <code>THREADS_USER_ID</code></strong>
            <small>Allows <code>post_threads</code> actions to publish text threads up to 500 characters</small>
          </div>
          <p className="hint">To publish, assign a task with type <strong>Post to Threads</strong> to your Threads media relationship agent and approve the generated draft.</p>
        </section>
      )}

      {channels?.find((c) => c.key === activeTab) && (() => {
        const c = channels.find((item) => item.key === activeTab)!;
        const res = tested[c.id];
        return (
          <section className="card">
            <div className="card-head">
              <h3>{c.label} Media Gateway</h3>
              <Pill tone={c.active ? "ok" : "warn"}>{c.active ? "Active" : "Inactive"}</Pill>
            </div>
            <div className="endpoint-box" style={{ margin: "12px 0" }}>
              <span>Publishing Endpoint URL</span>
              <code>{c.endpoint || "Not configured"}</code>
              <small>Key: <code>{c.key}</code> · {c.tokenSet ? "Bearer token saved" : "No token set"}</small>
            </div>
            {res && <p className={res.ok ? "ok-text" : "error"} style={{ margin: "8px 0" }}>{res.text}</p>}
            <div className="row" style={{ marginTop: "12px" }}>
              <button className="primary" onClick={() => void testChannel(c)}>Test Connection</button>
              <button onClick={() => { location.hash = "settings"; }}>Edit in Settings</button>
            </div>
            <p className="hint" style={{ marginTop: "14px" }}>Agents can send approved posts directly to this {c.label} channel by picking recipient <code>{c.key}</code> when assigned tasks.</p>
          </section>
        );
      })()}

      <section className="card table" style={{ marginTop: "24px" }}>
        <div className="report-head"><h3>Recent Social Media Agent Actions</h3><span className="muted">{data.actions.length} recent</span></div>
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
        ) : <Empty title="No social agent work yet" />}
      </section>

      {addingChannel && (
        <Modal title="Add Social Media Medium" submit="Add medium" onClose={() => setAddingChannel(false)}
          onSubmit={async (f) => {
            await api("/social-channels", {
              key: String(f.get("key") ?? "").trim().toLowerCase(),
              label: f.get("label"),
              endpoint: f.get("endpoint"),
              token: f.get("token"),
              active: true,
            });
            void reloadChannels();
          }}>
          <label>Medium Key<input name="key" maxLength={40} required autoFocus placeholder="linkedin or x or instagram" /></label>
          <label>Display Name<input name="label" maxLength={80} required placeholder="LinkedIn Page" /></label>
          <label>POST Endpoint URL<input name="endpoint" maxLength={500} placeholder="https://api.example.com/post" /></label>
          <label>Bearer Token<input name="token" type="password" maxLength={4000} placeholder="Optional API token" /></label>
          <p className="hint">Instantly adds a new tab in your Social Media hub and enables agents to publish content there.</p>
        </Modal>
      )}
    </>
  );
}
