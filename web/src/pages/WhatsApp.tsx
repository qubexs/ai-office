import { useState, type FormEvent } from "react";
import { api, type AdminChannel, type Level, type Me, type WhatsAppData } from "../api";
import type { Report } from "../App";
import { SOCIAL_PRESETS, type SocialPreset } from "../socialPresets";
import { Empty, Modal, Pill, sentence, when } from "../ui";
import { WhatsAppQRLogin } from "./WhatsAppQR";
import { TelegramQRLogin } from "./TelegramQR";
import { DiscordQRLogin } from "./DiscordQR";
import { ThreadsQRLogin } from "./ThreadsQR";
import { XQRLogin } from "./XQR";
import { LinkedInQRLogin } from "./LinkedInQR";
import { ExtensionConnect } from "./ExtensionConnect";
import { useData, useList } from "../useList";
import { TONE } from "./Dashboard";

function ConfigFlag({ ok, label }: { ok: boolean; label: string }) {
  return <Pill tone={ok ? "ok" : "idle"}>{label}: {ok ? "configured" : "not set"}</Pill>;
}

function MediumSetup({ preset, report, done }: { preset: SocialPreset; report: Report; done: () => void }) {
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api("/social-channels", {
        key: preset.key,
        label: f.get("label"),
        endpoint: f.get("endpoint"),
        token: f.get("token"),
        active: true,
      });
      done();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card">
      <div className="card-head">
        <h3>{preset.label}</h3>
        <Pill tone="idle">Not configured yet</Pill>
      </div>
      <p className="hint">{preset.hint} Once saved, {preset.label} becomes an active channel your media agents can publish to.</p>
      <form className="medium-setup" onSubmit={submit}>
        <div className="pair">
          <label>Display name<input name="label" defaultValue={preset.label} maxLength={80} required /></label>
          <label>Bearer token (optional)<input name="token" type="password" maxLength={4000} autoComplete="new-password" placeholder="API token or webhook secret" /></label>
        </div>
        <label>POST endpoint URL<input name="endpoint" maxLength={500} placeholder={`https://api.example.com/${preset.key}/post`} /></label>
        <div className="row">
          <button type="submit" className="primary" disabled={busy}>{busy ? "Saving…" : `Save & activate ${preset.label}`}</button>
          <span className="hint">Key: <code>{preset.key}</code> · you can edit it later in Settings → Social channels.</span>
        </div>
      </form>
    </section>
  );
}

function SocialPlatformLayout({
  title,
  subtitle,
  hint,
  sessionInfo,
  extKey,
  report,
  fallback,
  actions,
  sidebarOpen,
  setSidebarOpen,
  summary,
  canManage,
}: {
  canManage: boolean;
  title: string;
  subtitle: string;
  hint: string;
  sessionInfo: string;
  extKey: string;
  report: Report;
  fallback: React.ReactNode;
  actions: any[];
  sidebarOpen: boolean;
  setSidebarOpen: (v: boolean) => void;
  summary: { total: number; queued: number; running: number; done: number; waitingApproval: number; problems: number; repliesSent: number };
}) {
  const [actionSearch, setActionSearch] = useState("");
  const [actionStatusFilter, setActionStatusFilter] = useState("all");
  const [actionPageSize, setActionPageSize] = useState(10);
  const [actionPage, setActionPage] = useState(1);

  const filteredActions = actions.filter((a) => {
    const q = actionSearch.trim().toLowerCase();
    const matchSearch = !q || a.agent.toLowerCase().includes(q) || a.kind.toLowerCase().includes(q) || (a.preview ?? "").toLowerCase().includes(q) || String(a.caseId).includes(q);
    const matchStatus = actionStatusFilter === "all" || a.status === actionStatusFilter;
    return matchSearch && matchStatus;
  });

  const actionTotalPages = Math.max(1, Math.ceil(filteredActions.length / actionPageSize));
  const safeActionPage = Math.min(actionPage, actionTotalPages);
  const actionStartIndex = (safeActionPage - 1) * actionPageSize;
  const pagedActions = filteredActions.slice(actionStartIndex, actionStartIndex + actionPageSize);

  return (
    <>
      {/* Top Infographic / Report Status Bar */}
      <section className="card kpi-card-section" style={{ marginBottom: "20px" }}>
        <div className="card-head">
          <h3>Realtime {title} Report Status Infographic</h3>
          <span className="muted">Live overview of incoming reports and AI handling</span>
        </div>
        <div className="whatsapp-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: "12px", marginTop: "12px" }}>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Total</span><strong style={{ fontSize: "1.4rem", display: "block" }}>{summary.total}</strong>
          </div>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Queued</span><strong style={{ fontSize: "1.4rem", display: "block" }}>{summary.queued}</strong>
          </div>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Running</span><strong style={{ fontSize: "1.4rem", display: "block" }}>{summary.running}</strong>
          </div>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Done</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#0c6446" }}>{summary.done}</strong>
          </div>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Waiting Approval</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#7d4b00" }}>{summary.waitingApproval}</strong>
          </div>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Replies Sent</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#2038a8" }}>{summary.repliesSent}</strong>
          </div>
          <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
            <span>Problems / Failed</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#9d2019" }}>{summary.problems}</strong>
          </div>
        </div>
      </section>

      <div style={{ display: "grid", gridTemplateColumns: sidebarOpen ? "minmax(0, 1.8fr) minmax(320px, 1fr)" : "minmax(0, 1fr)", gap: "20px", alignItems: "start" }}>
        <div style={{ display: "grid", gap: "16px" }}>
          <section className="card table" style={{ margin: 0, padding: "16px" }}>
            <div className="report-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", padding: 0 }}>
              <h3>Recent {title} agent actions</h3>
              <span className="muted">{filteredActions.length} shown</span>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "10px", marginBottom: "14px" }}>
              <input type="text" placeholder="Search by agent, case # or preview text…" value={actionSearch} onChange={(e) => { setActionSearch(e.target.value); setActionPage(1); }} />
              <select value={actionStatusFilter} onChange={(e) => { setActionStatusFilter(e.target.value); setActionPage(1); }}>
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="done">Done</option>
                <option value="failed">Failed</option>
                <option value="blocked">Blocked</option>
              </select>
              <select value={actionPageSize} onChange={(e) => { setActionPageSize(Number(e.target.value)); setActionPage(1); }}>
                <option value={10}>10 per page</option>
                <option value={25}>25 per page</option>
                <option value={50}>50 per page</option>
              </select>
            </div>

            {pagedActions.length ? (
              <table style={{ width: "100%" }}>
                <thead><tr><th>Case</th><th>Agent</th><th>Action</th><th>Status</th><th>Draft / recipient</th><th>Updated</th></tr></thead>
                <tbody>
                  {pagedActions.map((a) => (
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
            ) : <Empty title={`No ${title} agent actions yet`} />}
            {filteredActions.length > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
                <span className="muted">
                  Showing {actionStartIndex + 1}–{Math.min(actionStartIndex + actionPageSize, filteredActions.length)} of {filteredActions.length} actions
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <button type="button" disabled={safeActionPage <= 1} onClick={() => setActionPage(safeActionPage - 1)}>« Previous</button>
                  <span className="muted" style={{ padding: "0 6px" }}>Page {safeActionPage} of {actionTotalPages}</span>
                  <button type="button" disabled={safeActionPage >= actionTotalPages} onClick={() => setActionPage(safeActionPage + 1)}>Next »</button>
                </div>
              </div>
            )}
          </section>
        </div>

        <div style={{ display: "grid", gap: "16px" }}>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="button" onClick={() => setSidebarOpen(!sidebarOpen)} style={{ background: "#e6ebff", color: "#2038a8", border: "1px solid #b3c2ff", padding: "0.3rem 0.8rem", borderRadius: "6px", fontSize: "0.85rem", fontWeight: 500 }}>
              {sidebarOpen ? "« Hide Control Sidebar" : "Show Control Sidebar »"}
            </button>
          </div>
          {sidebarOpen && (
            <>
              <section className="card" style={{ margin: 0 }}>
                <div className="card-head">
                  <h3>{title} media relationship</h3>
                  <Pill tone="info">{subtitle}</Pill>
                </div>
                <p className="hint">{hint}</p>
                <div className="status-line" style={{ margin: "14px 0" }}>
                  <span>{title} session</span>
                  <strong>{sessionInfo}</strong>
                </div>
              </section>

              {canManage ? (
                <>
                  <ExtensionConnect extKey={extKey} label={title} report={report} />
                  <div style={{ background: "#fff", padding: "16px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                    <h4 style={{ marginBottom: "10px" }}>{title} API fallback</h4>
                    {fallback}
                  </div>
                </>
              ) : <p className="hint">An admin manages the {title} connection.</p>}
            </>
          )}
        </div>
      </div>
    </>
  );
}

export function WhatsApp({ me, levels, report }: { me: Me; levels?: Level[]; report: Report }) {
  const [data, load] = useData<WhatsAppData>("/whatsapp", report);
  const [telegramData, loadTelegram] = useData<WhatsAppData>("/telegram", report);
  const [channels, reloadChannels] = useList<AdminChannel>("/social-channels", report);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<string>("whatsapp");
  const [addingChannel, setAddingChannel] = useState(false);
  const [tested, setTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Search & Filters for future-proof scale management
  const [msgSearch, setMsgSearch] = useState("");
  const [msgStatusFilter, setMsgStatusFilter] = useState("all");
  const [actionSearch, setActionSearch] = useState("");
  const [actionStatusFilter, setActionStatusFilter] = useState("all");
  const [msgPageSize, setMsgPageSize] = useState(10);
  const [actionPageSize, setActionPageSize] = useState(10);
  const [msgPage, setMsgPage] = useState(1);
  const [actionPage, setActionPage] = useState(1);

  if (!data || !telegramData) return <p>Loading social media…</p>;

  const st = data.status, s = data.summary;
  const ready = st.extensionActive && st.verifyTokenConfigured && st.appSecretConfigured;
  const canSimulate = me.role !== "staff" && st.extensionActive;

  // Telegram state
  const tData = telegramData;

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

  const builtin = [
    { key: "whatsapp", label: "WhatsApp" },
    { key: "telegram", label: "Telegram" },
    { key: "discord", label: "Discord" },
    { key: "threads", label: "Threads" },
    { key: "x", label: "X / Twitter" },
    { key: "linkedin", label: "LinkedIn" },
  ];
  const builtinKeys = new Set(builtin.map((b) => b.key));
  const list = channels ?? [];
  const media: { key: string; label: string; short: string; channel?: AdminChannel }[] = [
    ...SOCIAL_PRESETS.filter((p) => !builtinKeys.has(p.key))
      .map((p) => ({ key: p.key, label: p.label, short: p.short, channel: list.find((c) => c.key === p.key) })),
    ...list.filter((c) => !builtinKeys.has(c.key) && !SOCIAL_PRESETS.some((p) => p.key === c.key))
      .map((c) => ({ key: c.key, label: c.label, short: c.label.slice(0, 2).toUpperCase(), channel: c })),
  ];
  const activeChannel = list.find((c) => c.key === activeTab);
  const activePreset = SOCIAL_PRESETS.find((p) => p.key === activeTab && !builtinKeys.has(p.key));

  // Filtered messages
  const filteredMessages = (data.messages ?? []).filter((m) => {
    const q = msgSearch.trim().toLowerCase();
    const matchSearch = !q || m.from.toLowerCase().includes(q) || (m.name ?? "").toLowerCase().includes(q) || (m.body ?? "").toLowerCase().includes(q);
    const matchStatus = msgStatusFilter === "all" || (m.caseStatus ?? "unknown") === msgStatusFilter;
    return matchSearch && matchStatus;
  });

  // Filtered actions
  const filteredActions = (data.actions ?? []).filter((a) => {
    const q = actionSearch.trim().toLowerCase();
    const matchSearch = !q || a.agent.toLowerCase().includes(q) || a.kind.toLowerCase().includes(q) || (a.preview ?? "").toLowerCase().includes(q) || String(a.caseId).includes(q);
    const matchStatus = actionStatusFilter === "all" || a.status === actionStatusFilter;
    return matchSearch && matchStatus;
  });

  const telegramFilteredActions = (tData.actions ?? []).filter((a) => {
    const q = actionSearch.trim().toLowerCase();
    const matchSearch = !q || a.agent.toLowerCase().includes(q) || a.kind.toLowerCase().includes(q) || (a.preview ?? "").toLowerCase().includes(q) || String(a.caseId).includes(q);
    const matchStatus = actionStatusFilter === "all" || a.status === actionStatusFilter;
    return matchSearch && matchStatus;
  });

  const msgTotalPages = Math.max(1, Math.ceil(filteredMessages.length / msgPageSize));
  const safeMsgPage = Math.min(msgPage, msgTotalPages);
  const msgStartIndex = (safeMsgPage - 1) * msgPageSize;
  const pagedMessages = filteredMessages.slice(msgStartIndex, msgStartIndex + msgPageSize);

  const actionTotalPages = Math.max(1, Math.ceil(filteredActions.length / actionPageSize));
  const safeActionPage = Math.min(actionPage, actionTotalPages);
  const actionStartIndex = (safeActionPage - 1) * actionPageSize;
  const pagedActions = filteredActions.slice(actionStartIndex, actionStartIndex + actionPageSize);

  return (
    <>
      <div className="live-strip">
        <span className="live-dot" />
        <strong>Social media relationship hub is live</strong>
        <small>Refreshes every 5 seconds · WhatsApp, Telegram, Discord, Threads, X, LinkedIn and every connected social platform</small>
        <button type="button" onClick={() => { void load(); void loadTelegram(); }}>Refresh now</button>
      </div>

      <div className="sm-tabs" role="tablist" aria-label="Social media platforms">
        {builtin.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={activeTab === t.key}
            className={`sm-tab ${activeTab === t.key ? "on" : ""}`} onClick={() => setActiveTab(t.key)}>
            <i className={`sm-dot ${t.key === "whatsapp" ? (ready ? "ok" : "idle") : (data.actions.some((a) => a.kind === (t.key === "telegram" ? "send_telegram" : t.key === "discord" ? "send_discord" : t.key === "threads" ? "post_threads" : t.key === "x" ? "post_x" : "post_linkedin")) ? "ok" : "idle")}`} />
            {t.label}
          </button>
        ))}
        {media.map((m) => (
          <button key={m.key} type="button" role="tab" aria-selected={activeTab === m.key}
            className={`sm-tab ${activeTab === m.key ? "on" : ""}`} onClick={() => setActiveTab(m.key)}>
            <i className={`sm-dot ${m.channel?.active ? "ok" : "idle"}`} />
            {m.label}
          </button>
        ))}
        <button type="button" className="sm-tab sm-add" onClick={() => setAddingChannel(true)}>+ Add medium</button>
      </div>

      {activeTab === "whatsapp" && (
        <>
          {!st.extensionActive && (
            <section className="card" style={{ marginBottom: "20px", borderColor: "#e5a3a3", background: "#fff6f6" }}>
              <p className="error"><strong>WhatsApp extension is inactive.</strong> Incoming webhooks, simulated reports, QR login and replies are paused. Enable the WhatsApp extension in <a href="#settings/integrations">Settings → Integrations</a> to activate it.</p>
            </section>
          )}

          {/* Top Infographic / Report Status Bar */}
          <section className="card kpi-card-section" style={{ marginBottom: "20px" }}>
            <div className="card-head">
              <h3>Realtime WhatsApp Report Status Infographic</h3>
              <span className="muted">Live overview of incoming reports and AI handling</span>
            </div>
            <div className="whatsapp-kpis" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: "12px", marginTop: "12px" }}>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Total</span><strong style={{ fontSize: "1.4rem", display: "block" }}>{s.total}</strong>
              </div>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Queued</span><strong style={{ fontSize: "1.4rem", display: "block" }}>{s.queued}</strong>
              </div>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Running</span><strong style={{ fontSize: "1.4rem", display: "block" }}>{s.running}</strong>
              </div>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Done</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#0c6446" }}>{s.done}</strong>
              </div>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Waiting Approval</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#7d4b00" }}>{s.waitingApproval}</strong>
              </div>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Replies Sent</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#2038a8" }}>{s.repliesSent}</strong>
              </div>
              <div className="kpi-box" style={{ background: "#f8f9fc", padding: "12px", borderRadius: "8px", border: "1px solid var(--line)" }}>
                <span>Problems / Failed</span><strong style={{ fontSize: "1.4rem", display: "block", color: "#9d2019" }}>{s.problems}</strong>
              </div>
            </div>
          </section>

          {/* Two-Column Swapped Layout with Collapsible Right Sidebar */}
          <div style={{ display: "grid", gridTemplateColumns: sidebarOpen ? "minmax(0, 1.8fr) minmax(320px, 1fr)" : "minmax(0, 1fr)", gap: "20px", alignItems: "start" }}>
            
            {/* Left Column (Main / Wider Content): Incoming Reports & Recent Actions */}
            <div style={{ display: "grid", gap: "16px" }}>
              
              {/* Incoming WhatsApp Reports Table with Search, Filter & Pagination */}
              <section className="card table" style={{ margin: 0, padding: "16px" }}>
                <div className="report-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", padding: 0 }}>
                  <h3>Incoming WhatsApp reports</h3>
                  <span className="muted">{filteredMessages.length} of {data.messages.length} shown</span>
                </div>
                
                <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "10px", marginBottom: "14px" }}>
                  <input type="text" placeholder="Search by name, phone or message text…" value={msgSearch} onChange={(e) => { setMsgSearch(e.target.value); setMsgPage(1); }} />
                  <select value={msgStatusFilter} onChange={(e) => { setMsgStatusFilter(e.target.value); setMsgPage(1); }}>
                    <option value="all">All Statuses</option>
                    <option value="queued">Queued</option>
                    <option value="running">Running</option>
                    <option value="done">Done</option>
                    <option value="failed">Failed</option>
                  </select>
                  <select value={msgPageSize} onChange={(e) => { setMsgPageSize(Number(e.target.value)); setMsgPage(1); }}>
                    <option value={10}>10 per page</option>
                    <option value={25}>25 per page</option>
                    <option value={50}>50 per page</option>
                  </select>
                </div>

                {pagedMessages.length ? (
                  <table style={{ width: "100%" }}>
                    <thead><tr><th>Received</th><th>Sender</th><th>Message</th><th>Case</th><th>Location</th></tr></thead>
                    <tbody>
                      {pagedMessages.map((m) => (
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
                ) : <Empty title="No WhatsApp reports match your filter">Try clearing your search or status filter.</Empty>}
                {filteredMessages.length > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
                    <span className="muted">
                      Showing {msgStartIndex + 1}–{Math.min(msgStartIndex + msgPageSize, filteredMessages.length)} of {filteredMessages.length} reports
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <button type="button" disabled={safeMsgPage <= 1} onClick={() => setMsgPage(safeMsgPage - 1)}>« Previous</button>
                      <span className="muted" style={{ padding: "0 6px" }}>Page {safeMsgPage} of {msgTotalPages}</span>
                      <button type="button" disabled={safeMsgPage >= msgTotalPages} onClick={() => setMsgPage(safeMsgPage + 1)}>Next »</button>
                    </div>
                  </div>
                )}
              </section>

              {/* Recent Agent Actions Table with Search, Filter & Pagination */}
              <section className="card table" style={{ margin: 0, padding: "16px" }}>
                <div className="report-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", padding: 0 }}>
                  <h3>Recent social media agent actions</h3>
                  <span className="muted">{filteredActions.length} of {data.actions.length} shown</span>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: "10px", marginBottom: "14px" }}>
                  <input type="text" placeholder="Search by agent, case # or preview text…" value={actionSearch} onChange={(e) => { setActionSearch(e.target.value); setActionPage(1); }} />
                  <select value={actionStatusFilter} onChange={(e) => { setActionStatusFilter(e.target.value); setActionPage(1); }}>
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="done">Done</option>
                    <option value="failed">Failed</option>
                    <option value="blocked">Blocked</option>
                  </select>
                  <select value={actionPageSize} onChange={(e) => { setActionPageSize(Number(e.target.value)); setActionPage(1); }}>
                    <option value={10}>10 per page</option>
                    <option value={25}>25 per page</option>
                    <option value={50}>50 per page</option>
                  </select>
                </div>

                {pagedActions.length ? (
                  <table style={{ width: "100%" }}>
                    <thead><tr><th>Case</th><th>Agent</th><th>Action</th><th>Status</th><th>Draft / recipient</th><th>Updated</th></tr></thead>
                    <tbody>
                      {pagedActions.map((a) => (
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
                ) : <Empty title="No social agent actions match your filter" />}
                {filteredActions.length > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "14px", paddingTop: "12px", borderTop: "1px solid var(--line)" }}>
                    <span className="muted">
                      Showing {actionStartIndex + 1}–{Math.min(actionStartIndex + actionPageSize, filteredActions.length)} of {filteredActions.length} actions
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <button type="button" disabled={safeActionPage <= 1} onClick={() => setActionPage(safeActionPage - 1)}>« Previous</button>
                      <span className="muted" style={{ padding: "0 6px" }}>Page {safeActionPage} of {actionTotalPages}</span>
                      <button type="button" disabled={safeActionPage >= actionTotalPages} onClick={() => setActionPage(safeActionPage + 1)}>Next »</button>
                    </div>
                  </div>
                )}
              </section>

            </div>

            {/* Right Column (Narrower / Smaller Sidebar with Hide/Unhide Toggle) */}
            <div style={{ display: "grid", gap: "16px" }}>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="button" onClick={() => setSidebarOpen(!sidebarOpen)} style={{ background: "#e6ebff", color: "#2038a8", border: "1px solid #b3c2ff", padding: "0.3rem 0.8rem", borderRadius: "6px", fontSize: "0.85rem", fontWeight: 500 }}>
                  {sidebarOpen ? "« Hide Control Sidebar" : "Show Control Sidebar »"}
                </button>
              </div>

              {sidebarOpen && (
                <>
                  <section className="card" style={{ margin: 0 }}>
                    <div className="card-head">
                      <h3>Meta Cloud API webhook</h3>
                      <Pill tone={ready ? "ok" : "warn"}>{ready ? "Webhook ready" : "Setup needed"}</Pill>
                    </div>
                    <div className="endpoint-box">
                      <span>Callback URL</span>
                      <code>{st.webhookUrl}</code>
                      <small>Verify token header is checked by Meta on <code>GET {st.webhookPath}</code>; signed messages use <code>POST {st.webhookPath}</code>.</small>
                    </div>
                    <div className="status-flags" style={{ marginTop: "10px" }}>
                      <ConfigFlag ok={st.verifyTokenConfigured} label="Verify token" />
                      <ConfigFlag ok={st.appSecretConfigured} label="App secret" />
                      <ConfigFlag ok={st.accessTokenConfigured} label="Access token" />
                      <ConfigFlag ok={st.phoneNumberIdConfigured} label="Phone number ID" />
                    </div>
                    <dl className="worker-meta whatsapp-meta" style={{ marginTop: "10px" }}>
                      <div><dt>Default location</dt><dd>{st.floor}</dd></div>
                      <div><dt>Environment</dt><dd>{st.environment}</dd></div>
                      <div><dt>Reply approval</dt><dd>{st.replyNeedsApproval ? "Human approval required" : "Automatic"}</dd></div>
                      <div><dt>Phone number ID</dt><dd>{st.phoneNumberId ?? "—"}</dd></div>
                    </dl>
                    <p className="hint">Flow: client message → webhook creates a case → <strong>WhatsApp intake agent</strong> classifies it → <strong>Social reply agent</strong> drafts an acknowledgment → approval → <code>send_whatsapp</code> sends the reply.</p>
                  </section>

                  {me.role === "admin" && <WhatsAppQRLogin report={report} />}

                  {canSimulate && (
                    <section className="card" style={{ margin: 0 }}>
                      <form className="simulate-form" onSubmit={simulate}>
                        <h4>Simulate an incoming WhatsApp report</h4>
                        <div className="pair">
                          <label>From phone<input name="from" placeholder="+60123456789" required minLength={5} maxLength={30} /></label>
                          <label>Sender name<input name="name" placeholder="Client name" maxLength={80} /></label>
                        </div>
                        <label>Message<textarea name="message" rows={3} placeholder="My invoice is wrong / I need help with…" required maxLength={4000} /></label>
                        {me.floor === "*" && levels && (
                          <label>Location
                            <select name="floor" defaultValue={st.floor}>
                              {levels.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
                            </select>
                          </label>
                        )}
                        <button type="submit" className="primary" disabled={busy} style={{ width: "100%", marginTop: "8px" }}>{busy ? "Sending…" : "Simulate report"}</button>
                      </form>
                    </section>
                  )}
                </>
              )}
            </div>

          </div>
        </>
      )}

      {activeTab === "telegram" && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title="Telegram"
          subtitle="Web QR first · Bot API fallback"
          hint="Link your Telegram account by scanning the web-app QR code in the background extension service. If web QR is unavailable, the bot API fallback still works."
          sessionInfo="Web QR session or TELEGRAM_BOT_TOKEN fallback (allows send_telegram tasks)"
          extKey="telegram"
          report={report}
          fallback={<TelegramQRLogin report={report} />}
          actions={tData.actions}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={tData.summary}
        />
      )}

      {activeTab === "discord" && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title="Discord"
          subtitle="Web QR first · Bot API fallback"
          hint="Link your Discord account by scanning the web-app QR code in the background extension service. If web QR is unavailable, the Discord bot API fallback still works."
          sessionInfo="Web QR session or DISCORD_BOT_TOKEN fallback (allows send_discord tasks)"
          extKey="discord"
          report={report}
          fallback={<DiscordQRLogin report={report} />}
          actions={data.actions.filter(a => a.kind === 'send_discord' || a.kind.includes('discord'))}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={s}
        />
      )}

      {activeTab === "threads" && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title="Threads"
          subtitle="Web QR first · Threads API fallback"
          hint="Link your Threads account with the web-app QR session in the background extension service. If web QR is unavailable, the Threads API fallback still works."
          sessionInfo="Web QR session or Threads user ID & access token fallback"
          extKey="threads"
          report={report}
          fallback={<ThreadsQRLogin report={report} />}
          actions={data.actions.filter(a => a.kind === 'post_threads' || a.kind.includes('threads'))}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={s}
        />
      )}

      {activeTab === "x" && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title="X / Twitter"
          subtitle="Web QR first · X API fallback"
          hint="Link your X account with the web-app QR session in the background extension service. If web QR is unavailable, X API v2 / OAuth fallback still works."
          sessionInfo="Web QR session or bearer token / OAuth client fallback"
          extKey="x"
          report={report}
          fallback={<XQRLogin report={report} />}
          actions={data.actions.filter(a => a.kind === 'post_x' || a.kind.includes('x'))}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={s}
        />
      )}

      {activeTab === "linkedin" && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title="LinkedIn"
          subtitle="Web QR first · LinkedIn API fallback"
          hint="Link your LinkedIn account with the web-app QR session in the background extension service. If web QR is unavailable, OAuth / access token fallback still works."
          sessionInfo="Web QR session or access token / OAuth client fallback"
          extKey="linkedin"
          report={report}
          fallback={<LinkedInQRLogin report={report} />}
          actions={data.actions.filter(a => a.kind === 'post_linkedin' || a.kind.includes('linkedin'))}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={s}
        />
      )}

      {activePreset && ["instagram", "tiktok", "facebook", "blog", "youtube"].includes(activePreset.key) && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title={activePreset.label}
          subtitle="Web QR first · API / Webhook fallback"
          hint={`Link your ${activePreset.label} account with the web-app QR session in the background extension service or configure the endpoint below.`}
          sessionInfo="Web QR session or custom webhook / API endpoint fallback"
          extKey={activePreset.key}
          report={report}
          actions={data.actions.filter(a => a.kind.includes(activePreset.key) || a.preview.toLowerCase().includes(activePreset.key))}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={s}
          fallback={
            activeChannel ? (
              <div>
                <p className="ok-text" style={{ marginBottom: "10px" }}>Configured: <code>{activeChannel.endpoint || activeChannel.key}</code></p>
                <button className="primary" onClick={() => void testChannel(activeChannel)}>Test connection</button>
              </div>
            ) : me.role === "admin" ? (
              <MediumSetup preset={activePreset} report={report} done={() => { void reloadChannels(); }} />
            ) : (
              <p className="hint">Ask an administrator to connect {activePreset.label} in Settings.</p>
            )
          }
        />
      )}

      {activeChannel && !SOCIAL_PRESETS.some(p => p.key === activeTab) && (
        <SocialPlatformLayout
          canManage={me.role === "admin"}
          title={activeChannel.label}
          subtitle="Custom Channel · Webhook / API"
          hint={`Publishing endpoint connected for ${activeChannel.label}.`}
          sessionInfo={`Endpoint: ${activeChannel.endpoint || "Not configured"}`}
          extKey={activeChannel.key}
          report={report}
          actions={data.actions.filter(a => a.kind.includes(activeChannel.key))}
          sidebarOpen={sidebarOpen}
          setSidebarOpen={setSidebarOpen}
          summary={s}
          fallback={
            <div>
              <p className="ok-text" style={{ marginBottom: "10px" }}>{activeChannel.tokenSet ? "Bearer token saved" : "No token set"}</p>
              <button className="primary" onClick={() => void testChannel(activeChannel)}>Test connection</button>
            </div>
          }
        />
      )}

      {!activeChannel && activePreset && !["instagram", "tiktok", "facebook", "blog", "youtube"].includes(activePreset.key) && (
        <MediumSetup preset={activePreset} report={report} done={() => { void reloadChannels(); }} />
      )}

      {addingChannel && (
        <Modal title="Add Social Media Medium" submit="Add medium" onClose={() => setAddingChannel(false)}
          onSubmit={async (f) => {
            await api("/social-channels", {
              key: String(f.get("key") ?? "").trim().toLowerCase(),
              label: String(f.get("label") ?? "").trim(),
              endpoint: String(f.get("endpoint") ?? "").trim(),
              token: String(f.get("token") ?? "").trim(),
              active: true,
            });
            setAddingChannel(false);
            await reloadChannels();
          }}>
          <label>Platform key<input name="key" placeholder="e.g. mastodon, discord, custom" required maxLength={40} /></label>
          <label>Display name<input name="label" placeholder="Mastodon / Custom Channel" required maxLength={80} /></label>
          <label>Webhook / API endpoint<input name="endpoint" placeholder="https://api.example.com/webhook" maxLength={500} /></label>
          <label>Bearer token / secret<input name="token" type="password" placeholder="API token or secret" maxLength={4000} /></label>
        </Modal>
      )}
    </>
  );
}
