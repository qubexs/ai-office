import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import type { Report } from "../App";
import { Pill } from "../ui";

const STATUS_LABEL: Record<string, string> = {
  connected: "Connected",
  qr_ready: "Scan the QR code",
  initializing: "Starting…",
  disconnected: "Disconnected",
};

interface DiscordChannel {
  id: string;
  name: string;
  type: number;
  position: number;
}

interface DiscordExtStatus {
  status: string;
  qr: string;
  link: string;
  botId: string;
  botUsername: string;
  guildId: string;
  guildName: string;
  channelId: string;
  channelName: string;
  channels: DiscordChannel[];
  tokenSet: boolean;
  error?: string;
}

export function DiscordQRLogin({ report }: { report: Report }) {
  const [state, setState] = useState<DiscordExtStatus>({
    status: "disconnected", qr: "", link: "", botId: "", botUsername: "",
    guildId: "", guildName: "", channelId: "", channelName: "", channels: [],
    tokenSet: false, error: "",
  });
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [sendChannelId, setSendChannelId] = useState("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState("");
  const sendTouchedRef = useRef(false);

  async function checkStatus() {
    try {
      const res = await api<DiscordExtStatus>("/discord-ext/status");
      setState(res);
      if (res.channelId && !sendTouchedRef.current) setSendChannelId(res.channelId);
    } catch {
      // keep the last known state while the server is restarting
    }
  }

  useEffect(() => {
    void checkStatus();
    const interval = setInterval(() => void checkStatus(), 2500);
    return () => clearInterval(interval);
  }, []);

  async function connect() {
    setBusy(true);
    setResult("");
    try {
      await api("/discord-ext/connect", token.trim() ? { token: token.trim() } : {});
      setToken("");
      sendTouchedRef.current = false;
      await checkStatus();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    setBusy(true);
    try {
      await api("/discord-ext/restart", {});
      await checkStatus();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await api("/discord-ext/disconnect", {});
      sendTouchedRef.current = false;
      setSendChannelId("");
      setResult("");
      await checkStatus();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function chooseDefaultChannel(channelId: string) {
    setBusy(true);
    try {
      await api("/discord-ext/channel", { channelId });
      sendTouchedRef.current = false;
      await checkStatus();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setResult("");
    try {
      const channelId = sendChannelId || state.channelId;
      await api("/discord-ext/send", { channelId, message });
      setResult("Message sent ✅");
      setMessage("");
    } catch (error) {
      report(error);
      setResult(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  const status = state.status;
  const tone = status === "connected" ? "ok" : status === "qr_ready" || status === "initializing" ? "warn" : "idle";
  const hasChannels = state.channels.length > 0;

  return (
    <section className="card" style={{ marginTop: 16 }}>
      <div className="card-head">
        <h3>Discord bot API fallback <small className="muted" style={{ fontWeight: 400 }}>· optional</small></h3>
        <Pill tone={tone}>{STATUS_LABEL[status] ?? status}</Pill>
      </div>
      <p className="hint">
        Fallback when web-app QR login is not available: link a Discord bot. Create a bot in the Discord Developer Portal, paste its token once,
        then scan the QR or open the authorization link, choose your server and authorize the bot — your channel is linked automatically.
      </p>

      <div className="columns whatsapp-top" style={{ marginTop: 14 }}>
        <div>
          <h4>1. Connect your Discord</h4>
          <div className="status-flags">
            <Pill tone={status === "connected" ? "ok" : "idle"}>Session: {status === "connected" ? "linked" : "not linked"}</Pill>
            {state.tokenSet && <Pill tone="info">Bot token saved</Pill>}
          </div>

          {status !== "connected" && (
            <div style={{ marginTop: 12 }}>
              <label className="hint" style={{ display: "block", marginBottom: 4 }}>
                Bot token {state.tokenSet ? "(leave blank to keep saved token)" : "(from Discord Developer Portal → Bot → Reset Token)"}
              </label>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={state.tokenSet ? "Saved — leave blank to keep" : "Discord bot token"}
                  maxLength={200}
                  autoComplete="new-password"
                  style={{ flex: "1 1 220px" }}
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() => void connect()}
                  disabled={busy}
                >
                  {busy ? "Starting Discord…" : state.tokenSet ? "Generate QR code" : "Save token & generate QR"}
                </button>
                {(status === "qr_ready" || status === "initializing") && (
                  <button type="button" onClick={() => void restart()} disabled={busy}>
                    {busy ? "Refreshing…" : "New QR code"}
                  </button>
                )}
              </div>
            </div>
          )}

          {state.qr && status === "qr_ready" && (
            <div style={{ marginTop: 14, textAlign: "center", background: "#fff", color: "#132140", padding: 16, borderRadius: 8, display: "inline-block" }}>
              <img src={state.qr} alt="Discord authorization QR code" style={{ width: 240, height: 240 }} />
              <p className="hint" style={{ margin: "8px 0 0" }}>
                {state.botUsername ? <>Bot: <strong>@{state.botUsername}</strong><br /></> : null}
                Scan with your phone camera or <a href={state.link} target="_blank" rel="noreferrer">open the Discord authorization link</a>,
                choose a server and authorize the bot.
              </p>
              <p className="hint" style={{ margin: "4px 0 0" }}>
                Permissions requested: View Channels, Send Messages and Embed Links.
              </p>
            </div>
          )}

          {status === "connected" && (
            <>
              <p className="hint">
                Discord is linked{state.botUsername ? <> via <strong>@{state.botUsername}</strong></> : null}
                {state.guildName ? <> to <strong>{state.guildName}</strong></> : null}
                {state.channelName ? <> · default channel <strong>#{state.channelName}</strong></> : null}
                {state.channelId ? <> (<code>{state.channelId}</code>)</> : null}.
              </p>
              {hasChannels && (
                <label className="hint" style={{ display: "grid", gap: 4, marginTop: 10, maxWidth: 320 }}>
                  Default channel for tasks and alerts
                  <select
                    value={state.channelId}
                    disabled={busy}
                    onChange={(e) => void chooseDefaultChannel(e.target.value)}
                  >
                    {state.channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>#{channel.name}</option>
                    ))}
                  </select>
                </label>
              )}
              <div style={{ marginTop: 10 }}>
                <button type="button" onClick={() => void disconnect()} disabled={busy}>
                  {busy ? "Unlinking…" : "Unlink Discord"}
                </button>
              </div>
            </>
          )}

          {state.error && status !== "connected" && (
            <p className="hint" style={{ color: "var(--danger, #dc2626)", marginTop: 8 }}>{state.error}</p>
          )}
        </div>

        {status === "connected" && (
          <div>
            <h4>2. Send a message</h4>
            <form className="simulate-form" onSubmit={send}>
              {hasChannels ? (
                <label>Channel
                  <select
                    value={sendChannelId || state.channelId}
                    onChange={(e) => { sendTouchedRef.current = true; setSendChannelId(e.target.value); }}
                  >
                    {state.channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>#{channel.name}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>Channel ID
                  <input
                    type="text"
                    placeholder="123456789012345678"
                    value={sendChannelId || state.channelId}
                    onChange={(e) => { sendTouchedRef.current = true; setSendChannelId(e.target.value); }}
                    maxLength={25}
                  />
                </label>
              )}
              <label>Message
                <textarea
                  rows={3}
                  placeholder="Hello from AI Office Discord!"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  required
                  maxLength={2000}
                />
              </label>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Sending…" : "Send Discord message"}
              </button>
            </form>
            {result && <p className="hint" style={{ marginTop: 8 }}>{result}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
