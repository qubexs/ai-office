import { useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import type { Report } from "../App";
import { Pill } from "../ui";

const STATUS_LABEL: Record<string, string> = {
  connected: "Connected",
  qr_ready: "Scan the QR code",
  initializing: "Starting…",
  disconnected: "Disconnected",
};

interface TelegramExtStatus {
  status: string;
  qr: string;
  link: string;
  botUsername: string;
  ticket: string;
  chatId: string;
  chatName: string;
  tokenSet: boolean;
  error?: string;
}

export function TelegramQRLogin({ report }: { report: Report }) {
  const [state, setState] = useState<TelegramExtStatus>({
    status: "disconnected", qr: "", link: "", botUsername: "", ticket: "",
    chatId: "", chatName: "", tokenSet: false, error: "",
  });
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [chatId, setChatId] = useState("");
  const [chatTouched, setChatTouched] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState("");

  async function checkStatus() {
    try {
      const res = await api<TelegramExtStatus>("/telegram-ext/status");
      setState(res);
      if (res.chatId && !chatTouched) setChatId(res.chatId);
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
      await api("/telegram-ext/connect", token.trim() ? { token: token.trim() } : {});
      setToken("");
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
      await api("/telegram-ext/restart", {});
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
      await api("/telegram-ext/disconnect", {});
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
      await api("/telegram-ext/send", { chatId, message });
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

  return (
    <section className="card" style={{ marginTop: 16 }}>
      <div className="card-head">
        <h3>Telegram bot API fallback <small className="muted" style={{ fontWeight: 400 }}>· optional</small></h3>
        <Pill tone={tone}>{STATUS_LABEL[status] ?? status}</Pill>
      </div>
      <p className="hint">
        Fallback when web-app QR login is not available: link a Telegram bot. Paste your <code>@BotFather</code> bot token once, generate a QR code,
        then scan it with Telegram and press <strong>Start</strong> — no webhook or restart needed.
      </p>

      <div className="columns whatsapp-top" style={{ marginTop: 14 }}>
        <div>
          <h4>1. Connect your Telegram</h4>
          <div className="status-flags">
            <Pill tone={status === "connected" ? "ok" : "idle"}>Session: {status === "connected" ? "linked" : "not linked"}</Pill>
            {state.tokenSet && <Pill tone="info">Bot token saved</Pill>}
          </div>

          {status !== "connected" && (
            <div style={{ marginTop: 12 }}>
              <label className="hint" style={{ display: "block", marginBottom: 4 }}>
                Bot token {state.tokenSet ? "(leave blank to keep saved token)" : "(paste from @BotFather)"}
              </label>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={state.tokenSet ? "Saved — leave blank to keep" : "123456789:ABCdef..."}
                  maxLength={200}
                  autoComplete="new-password"
                  style={{ flex: "1 1 220px" }}
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() => void connect()}
                  disabled={busy || status === "qr_ready" || status === "initializing"}
                >
                  {busy ? "Starting Telegram…" : state.tokenSet ? "Generate QR code" : "Save token & generate QR"}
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
              <img src={state.qr} alt="Telegram QR code" style={{ width: 240, height: 240 }} />
              <p className="hint" style={{ margin: "8px 0 0" }}>
                {state.botUsername ? <>Bot: <strong>@{state.botUsername}</strong><br /></> : null}
                Scan with Telegram or <a href={state.link} target="_blank" rel="noreferrer">open in Telegram</a>, then press <strong>Start</strong>.
              </p>
              {state.ticket && state.botUsername && (
                <p className="hint" style={{ margin: "4px 0 0" }}>
                  Or send <code>/start {state.ticket}</code> to <strong>@{state.botUsername}</strong>
                </p>
              )}
            </div>
          )}

          {status === "connected" && (
            <>
              <p className="hint">
                Telegram is linked{state.botUsername ? <> to <strong>@{state.botUsername}</strong></> : null}
                {state.chatName ? <> ({state.chatName})</> : null}
                {state.chatId ? <> · chat ID <code>{state.chatId}</code></> : null}.
              </p>
              <div style={{ marginTop: 10 }}>
                <button type="button" onClick={() => void disconnect()} disabled={busy}>
                  {busy ? "Unlinking…" : "Unlink Telegram"}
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
              <label>Chat ID or @channel
                <input
                  type="text"
                  placeholder="-1001234567890 or @channel"
                  value={chatId}
                  onChange={(e) => { setChatTouched(true); setChatId(e.target.value); }}
                  maxLength={120}
                />
              </label>
              <label>Message
                <textarea
                  rows={3}
                  placeholder="Hello from AI Office Telegram!"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  required
                  maxLength={4096}
                />
              </label>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Sending…" : "Send Telegram message"}
              </button>
            </form>
            {result && <p className="hint" style={{ marginTop: 8 }}>{result}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
