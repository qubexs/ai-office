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
  // Default media tabs are always present; any extra channel added in Settings appears after them.
  const media: { key: string; label: string; short: string; channel?: AdminChannel }[] = [
    ...SOCIAL_PRESETS.filter((p) => !builtinKeys.has(p.key))
      .map((p) => ({ key: p.key, label: p.label, short: p.short, channel: list.find((c) => c.key === p.key) })),
    ...list.filter((c) => !builtinKeys.has(c.key) && !SOCIAL_PRESETS.some((p) => p.key === c.key))
      .map((c) => ({ key: c.key, label: c.label, short: c.label.slice(0, 2).toUpperCase(), channel: c })),
  ];
  const activeChannel = list.find((c) => c.key === activeTab);
  const activePreset = SOCIAL_PRESETS.find((p) => p.key === activeTab);

  return (
    <>
      <div className="live-strip">
        <span className="live-dot" />
        <strong>Social media relationship hub is live</strong>
        <small>Refreshes every 5 seconds · WhatsApp, Telegram, Discord, Threads, X, LinkedIn and every connected social platform</small>
        <button type="button" onClick={() => void load()}>Refresh now</button>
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

          <WhatsAppQRLogin report={report} />
        </>
      )}

      {activeTab === "telegram" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>Telegram media relationship</h3>
              <Pill tone="info">Bot API</Pill>
            </div>
            <p className="hint">Monitor Telegram channels and groups, build media contacts and send approved updates through your bot.</p>
            <div className="status-line" style={{ margin: "14px 0" }}>
              <span>Telegram Bot Token</span>
              <strong>Configured via Telegram extension or <code>TELEGRAM_BOT_TOKEN</code></strong>
              <small>Allows <code>send_telegram</code> tasks with chat ids or <code>@channels</code></small>
            </div>
            <p className="hint">To assign work, go to <strong>Building</strong>, open a project, and add a task with type <strong>Send a Telegram message</strong> assigned to your hired Telegram media agent.</p>
          </section>
          <TelegramQRLogin report={report} />
        </>
      )}

      {activeTab === "discord" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>Discord media relationship</h3>
              <Pill tone="info">Discord Bot API</Pill>
            </div>
            <p className="hint">Monitor Discord servers and channels, build media contacts and send approved updates through your Discord bot.</p>
            <div className="status-line" style={{ margin: "14px 0" }}>
              <span>Discord Bot Token</span>
              <strong>Configured via Discord extension QR login or <code>DISCORD_BOT_TOKEN</code></strong>
              <small>Allows <code>send_discord</code> tasks with numeric channel IDs</small>
            </div>
            <p className="hint">To assign work, go to <strong>Building</strong>, open a project, and add a task with type <strong>Send a Discord message</strong> assigned to your hired Discord media agent.</p>
          </section>
          <DiscordQRLogin report={report} />
        </>
      )}

      {activeTab === "threads" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>Threads media relationship</h3>
              <Pill tone="info">Threads API</Pill>
            </div>
            <p className="hint">Engage media accounts on Threads, draft media posts and publish approved updates automatically.</p>
            <div className="status-line" style={{ margin: "14px 0" }}>
              <span>Threads User ID & Access Token</span>
              <strong>Configured via QR login or token</strong>
              <small>Allows <code>post_threads</code> actions to publish text threads up to 500 characters</small>
            </div>
            <p className="hint">To publish, assign a task with type <strong>Post to Threads</strong> to your Threads media relationship agent and approve the generated draft.</p>
          </section>
          <ThreadsQRLogin report={report} />
        </>
      )}

      {activeTab === "x" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>X / Twitter media relationship</h3>
              <Pill tone="info">X API v2</Pill>
            </div>
            <p className="hint">Post tweets up to 280 characters via X API v2 or OAuth2 QR login.</p>
            <div className="status-line" style={{ margin: "14px 0" }}>
              <span>X Bearer Token & Client ID</span>
              <strong>Configured via QR login or bearer token</strong>
              <small>Allows <code>post_x</code> actions to publish tweets</small>
            </div>
          </section>
          <XQRLogin report={report} />
        </>
      )}

      {activeTab === "linkedin" && (
        <>
          <section className="card">
            <div className="card-head">
              <h3>LinkedIn professional updates</h3>
              <Pill tone="info">LinkedIn API</Pill>
            </div>
            <p className="hint">Publish professional updates and articles to LinkedIn via OAuth or token.</p>
            <div className="status-line" style={{ margin: "14px 0" }}>
              <span>LinkedIn Access Token & Client ID</span>
              <strong>Configured via QR login or access token</strong>
              <small>Allows <code>post_linkedin</code> actions to publish updates</small>
            </div>
          </section>
          <LinkedInQRLogin report={report} />
        </>
      )}

      {activeChannel && (
        <section className="card">
          <div className="card-head">
            <h3>{activeChannel.label}</h3>
            <Pill tone={activeChannel.active ? "ok" : "warn"}>{activeChannel.active ? "Active" : "Inactive"}</Pill>
          </div>
          <div className="endpoint-box" style={{ margin: "12px 0" }}>
            <span>Publishing Endpoint URL</span>
            <code>{activeChannel.endpoint || "Not configured"}</code>
            <small>Key: <code>{activeChannel.key}</code> · {activeChannel.tokenSet ? "Bearer token saved" : "No token set"}</small>
          </div>
          {tested[activeChannel.id] && (
            <p className={tested[activeChannel.id].ok ? "ok-text" : "error"} style={{ margin: "8px 0" }}>{tested[activeChannel.id].text}</p>
          )}
          <div className="row" style={{ marginTop: "12px" }}>
            <button className="primary" onClick={() => void testChannel(activeChannel)}>Test connection</button>
            {me.role === "admin" && <button onClick={() => { location.hash = "settings"; }}>Edit in Settings</button>}
          </div>
          <p className="hint" style={{ marginTop: "14px" }}>Agents can publish approved posts to this {activeChannel.label} channel by picking recipient <code>{activeChannel.key}</code> when assigned tasks.</p>
        </section>
      )}

      {!activeChannel && activePreset && me.role === "admin" && (
        <MediumSetup preset={activePreset} report={report} done={() => { void reloadChannels(); }} />
      )}
      {!activeChannel && activePreset && me.role !== "admin" && (
        <section className="card">
          <div className="card-head"><h3>{activePreset.label}</h3><Pill tone="idle">Not configured yet</Pill></div>
          <p className="hint">{activePreset.hint} Ask an administrator to connect {activePreset.label} in Settings → Social channels.</p>
        </section>
      )}

      <section className="card table" style={{ marginTop: "24px" }}>
        <div className="report-head"><h3>Recent social media agent actions</h3><span className="muted">{data.actions.length} recent</span></div>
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
