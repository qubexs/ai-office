import { useState } from "react";
import { api, type AdminChannel, type ModelPrice, type SettingsData } from "../api";
import type { Report } from "../App";
import { Modal, Pill, sentence, when } from "../ui";
import { useData } from "../useList";

/** Ready-made labels for the social platforms most offices add first. The endpoint is yours to fill in. */
const PRESETS: { key: string; label: string; hint: string }[] = [
  { key: "x", label: "X / Twitter", hint: "Use your X API v2 post endpoint or an automation gateway." },
  { key: "linkedin", label: "LinkedIn", hint: "Use your LinkedIn posts endpoint or an automation gateway." },
  { key: "instagram", label: "Instagram", hint: "Instagram publishing needs a media container; point this at your gateway." },
  { key: "facebook", label: "Facebook", hint: "Use the page feed endpoint or an automation gateway." },
  { key: "tiktok", label: "TikTok", hint: "Point this at your TikTok publishing gateway." },
  { key: "blog", label: "Blog", hint: "Any internal or external blog publishing endpoint." },
  { key: "youtube", label: "YouTube", hint: "YouTube community post or video notification gateway." },
  { key: "discord", label: "Discord", hint: "Discord webhook endpoint for channel notifications." },
  { key: "slack", label: "Slack", hint: "Slack incoming webhook endpoint." },
];

function Status({ ok, label }: { ok: boolean; label: string }) {
  return <Pill tone={ok ? "ok" : "idle"}>{label}: {ok ? "ready" : "not set"}</Pill>;
}

function PriceRow({ price, report, reload }: { price: ModelPrice; report: Report; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api("/model-prices", { model: price.model, input: f.get("input"), output: f.get("output"), currency: "USD" });
      reload();
    } catch (error) { report(error); } finally { setBusy(false); }
  }
  return (
    <form className="price-row" onSubmit={save}>
      <strong>{price.model}</strong>
      <label>Input $ / 1M<input name="input" type="number" step="0.0001" min="0" defaultValue={price.input} required /></label>
      <label>Output $ / 1M<input name="output" type="number" step="0.0001" min="0" defaultValue={price.output} required /></label>
      <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}

function ChannelDialog({ channel, preset, onClose, done }: {
  channel?: AdminChannel; preset?: (typeof PRESETS)[number]; onClose: () => void; done: () => void;
}) {
  return (
    <Modal title={channel ? `Edit ${channel.label}` : "Add a social channel"} submit={channel ? "Save channel" : "Add channel"}
      onClose={onClose} onSubmit={(f) => api(channel ? `/social-channels/${channel.id}` : "/social-channels", {
        ...(channel ? {} : { key: String(f.get("key") ?? "").trim().toLowerCase() }),
        label: f.get("label"), endpoint: f.get("endpoint"), token: f.get("token"), active: f.has("active"),
      }).then(done)}>
      {!channel && (
        <label>Channel key<input name="key" defaultValue={preset?.key} maxLength={40} required autoFocus
          pattern="[a-z0-9][a-z0-9_-]*" placeholder="linkedin" />
          <small className="hint">This key is the recipient when you give an agent a social task.</small></label>
      )}
      <label>Name<input name="label" defaultValue={channel?.label ?? preset?.label} maxLength={80} required placeholder="LinkedIn page" /></label>
      <label>POST endpoint<input name="endpoint" defaultValue={channel?.endpoint ?? ""} maxLength={500}
        placeholder="https://api.example.com/posts" />
        <small className="hint">{preset?.hint ?? "Any endpoint that accepts JSON { text, channel }."} Your endpoint should ignore requests with test=true.</small></label>
      <label>Bearer token<input name="token" type="password" maxLength={4000} autoComplete="new-password"
        placeholder={channel?.tokenSet ? `Saved ${channel.tokenHint} — leave blank to keep` : "Optional"} /></label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={channel ? channel.active : true} />Switched on</label>
      <p className="hint">Add as many channels as you need: X, LinkedIn, Instagram, Facebook, TikTok, a company blog, or your own gateway. No code change is needed.</p>
    </Modal>
  );
}

export function Settings({ report }: { report: Report }) {
  const [data, reload] = useData<SettingsData>("/settings", report);
  const [dialog, setDialog] = useState<{ channel?: AdminChannel; preset?: (typeof PRESETS)[number] }>();
  const [tested, setTested] = useState<Record<number, { ok: boolean; text: string }>>({});

  if (!data) return <p>Loading settings…</p>;

  async function test(channel: AdminChannel) {
    setTested((t) => ({ ...t, [channel.id]: { ok: true, text: "Sending a test…" } }));
    try {
      const answer = await api<{ ok: boolean; note?: string; error?: string; status?: number }>(`/social-channels/${channel.id}/test`, {});
      setTested((t) => ({ ...t, [channel.id]: { ok: answer.ok,
        text: answer.ok ? answer.note ?? "The endpoint answered." : answer.error ?? answer.note ?? "The endpoint did not answer." } }));
    } catch (error) {
      setTested((t) => ({ ...t, [channel.id]: { ok: false, text: (error as Error).message } }));
    }
  }

  const { ai, integrations, signIn } = data;
  const models = [...new Set(data.prices.map((p) => p.model))];

  return (
    <>
      <div className="heading">
        <p className="muted">Integrations, social channels, model prices and sign-in. Secrets stay on the server; this page only shows whether they are set.</p>
        <button onClick={() => void reload()}>Refresh</button>
      </div>

      <div className="columns settings-columns">
        <section className="card">
          <div className="card-head"><h3>AI providers</h3><Pill tone={ai.mode === "live" ? "ok" : "warn"}>{sentence(ai.mode)} mode</Pill></div>
          <div className="status-line">
            <span>Cloud model</span>
            <strong>{ai.cloud.model ?? "not set"}</strong>
            <small>{ai.cloud.host ?? "set CLOUD_URL"} · {ai.cloud.keySet ? "key set" : "no key"}</small>
          </div>
          <div className="status-line">
            <span>Local model (sensitive data)</span>
            <strong>{ai.local.model ?? "not set"}</strong>
            <small>{ai.local.host ?? "set LOCAL_URL"} · {ai.local.keySet ? "key set" : "no key"}</small>
          </div>
          <p className="hint">Change providers with <code>MODEL_MODE</code>, <code>CLOUD_URL</code>, <code>CLOUD_MODEL</code>, <code>LOCAL_URL</code> and <code>LOCAL_MODEL</code> in <code>.env</code>, then restart the app and workers. Sensitive work never leaves the local address.</p>
          <p className="hint">Usage since {ai.usage.firstAt ? when(ai.usage.firstAt) : "the first model call"}: <strong>{ai.usage.calls}</strong> calls. See <a href="#usage">AI usage</a> for tokens and cost.</p>
        </section>

        <section className="card">
          <div className="card-head"><h3>Sign-in</h3><Pill tone="info">Password + QR always on</Pill></div>
          <div className="status-flags">
            <Status ok label="Password" />
            <Status ok label="QR approval" />
            {signIn.oauth.map((p) => <Status key={p.id} ok label={p.label} />)}
          </div>
          {!!signIn.oauth.length && (
            <ul className="callback-list">
              {signIn.oauth.map((p, i) => <li key={p.id}><strong>{p.label}</strong><code>{signIn.callbacks[i]}</code></li>)}
            </ul>
          )}
          <p className="hint">SSO auto-create is <strong>{signIn.autoCreate ? "on" : "off"}</strong>. Allowed email domains: {signIn.allowedDomains.length ? signIn.allowedDomains.join(", ") : "all"}.</p>
        </section>
      </div>

      <section className="card table">
        <div className="card-head">
          <h3>Social channels</h3>
          <button className="primary" onClick={() => setDialog({})}>Add channel</button>
        </div>
        <p className="hint">Add more platforms whenever you need them. Point a channel at the platform API or your own gateway; the agent sends <code>{`{ text, channel }`}</code> with an optional bearer token. The channel key is the task recipient.</p>
        <div className="preset-row">
          {PRESETS.map((preset) => (
            <button key={preset.key} type="button" onClick={() => setDialog({ preset })}>+ {preset.label}</button>
          ))}
        </div>
        {data.channels.length ? (
          <div className="channel-list">
            {data.channels.map((c) => (
              <div key={c.id} className={`channel ${c.active ? "" : "off"}`}>
                <div>
                  <strong>{c.label}</strong>
                  <small className="agent-id">key: {c.key}</small>
                  <code className="channel-endpoint">{c.endpoint || "no endpoint yet"}</code>
                  <small>{c.tokenSet ? `Token saved ${c.tokenHint}` : "No token"}{c.active ? "" : " · switched off"}</small>
                  {tested[c.id] && <small className={tested[c.id].ok ? "ok-text" : "error"}>{tested[c.id].text}</small>}
                </div>
                <div className="row">
                  <button onClick={() => void test(c)}>Test</button>
                  <button onClick={() => setDialog({ channel: c })}>Edit</button>
                  <button onClick={() => window.confirm(`Delete the ${c.label} channel?`) &&
                    api(`/social-channels/${c.id}/delete`, {}).then(() => void reload(), report)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        ) : <p className="report-empty">No extra social channel yet. Telegram and Threads work from their own credentials.</p>}
      </section>

      <section className="card">
        <div className="card-head"><h3>Model prices</h3><small className="muted">USD per 1 million tokens</small></div>
        <p className="hint">Token counts are recorded automatically from every model call. Add the price from your provider so <a href="#usage">AI usage</a> can show the cost. A model with no price is shown at cost 0.</p>
        {models.length ? (
          <div className="price-list">
            {data.prices.map((p) => <PriceRow key={p.model} price={p} report={report} reload={reload} />)}
          </div>
        ) : <p className="report-empty">No model has been called yet.</p>}
        <form className="price-row new-price" onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const f = new FormData(form);
          api("/model-prices", { model: f.get("model"), input: f.get("input"), output: f.get("output"), currency: "USD" })
            .then(() => { form.reset(); reload(); }, report);
        }}>
          <label>Model<input name="model" list="model-names" maxLength={120} required placeholder="gpt-4o-mini" /></label>
          <datalist id="model-names">{models.map((m) => <option key={m} value={m} />)}</datalist>
          <label>Input $ / 1M<input name="input" type="number" step="0.0001" min="0" required /></label>
          <label>Output $ / 1M<input name="output" type="number" step="0.0001" min="0" required /></label>
          <button type="submit" className="primary">Add price</button>
        </form>
      </section>

      <div className="columns settings-columns">
        <section className="card">
          <div className="card-head"><h3>WhatsApp, Telegram and Threads</h3></div>
          <div className="status-line"><span>WhatsApp Cloud API</span><strong>{integrations.whatsapp.configured ? "connected" : "recorded only"}</strong>
            <small>{integrations.whatsapp.phoneNumberId ?? "no phone number id"} · {integrations.whatsapp.verifyTokenSet ? "verify token set" : "verify token missing"} · {integrations.whatsapp.appSecretSet ? "app secret set" : "app secret missing"}</small></div>
          <div className="status-line"><span>Telegram bot</span><strong>{integrations.telegram.configured ? "connected" : "recorded only"}</strong>
            <small>{integrations.telegram.botTokenSet ? "bot token set" : "set TELEGRAM_BOT_TOKEN"}</small></div>
          <div className="status-line"><span>Threads</span><strong>{integrations.threads.configured ? "connected" : "recorded only"}</strong>
            <small>{integrations.threads.userId ?? "set THREADS_USER_ID"} · {integrations.threads.accessTokenSet ? "token set" : "token missing"}</small></div>
          <p className="hint">Tokens in <code>.env</code> are never shown here. Without credentials the action is recorded and waits for a person, so nothing is sent by accident.</p>
        </section>

        <section className="card">
          <div className="card-head"><h3>Mail and webhook</h3></div>
          <div className="status-line"><span>Mail provider</span><strong>{sentence(integrations.mail.provider)}</strong>
            <small>{integrations.mail.provider === "gmail" ? (integrations.mail.gmailReady ? "Google credentials ready" : "Google credentials incomplete") :
              integrations.mail.provider === "outlook" ? (integrations.mail.outlookReady ? "Microsoft credentials ready" : "Microsoft credentials incomplete") : "drafts are recorded only"}</small></div>
          <div className="status-line"><span>Webhook</span><strong>{integrations.webhook.configured ? integrations.webhook.host : "not connected"}</strong>
            <small>{integrations.webhook.secretSet ? "signing secret set" : "set WEBHOOK_SECRET"}</small></div>
          <p className="hint">Everything else (CRM, accounting, calendar, sending) goes to <code>WEBHOOK_URL</code> with an HMAC signature and an idempotency key.</p>
          <p className="hint">Environment: <strong>{data.app.environment}</strong> · {data.app.database} · <code>{data.app.origin}</code></p>
        </section>
      </div>

      {dialog && <ChannelDialog channel={dialog.channel} preset={dialog.preset}
        onClose={() => setDialog(undefined)} done={() => { setDialog(undefined); void reload(); }} />}
    </>
  );
}
