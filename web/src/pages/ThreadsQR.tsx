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

interface ThreadsExtStatus {
  status: string;
  qr: string;
  link: string;
  userId: string;
  username: string;
  tokenSet: boolean;
  appIdSet: boolean;
  error?: string;
}

export function ThreadsQRLogin({ report }: { report: Report }) {
  const [state, setState] = useState<ThreadsExtStatus>({
    status: "disconnected", qr: "", link: "", userId: "", username: "",
    tokenSet: false, appIdSet: false, error: "",
  });
  const [token, setToken] = useState("");
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState("");

  async function checkStatus() {
    try {
      const res = await api<ThreadsExtStatus>("/threads-ext/status");
      setState(res);
    } catch {
      // keep last state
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
      await api("/threads-ext/connect", {
        ...(token.trim() ? { token: token.trim() } : {}),
        ...(appId.trim() ? { appId: appId.trim() } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
      });
      setToken("");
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
      await api("/threads-ext/disconnect", {});
      setResult("");
      await checkStatus();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!message.trim()) return;
    setBusy(true);
    setResult("");
    try {
      const res = await api<{ ok: boolean; postId: string }>("/threads-ext/send", { message: message.trim() });
      setResult(`Published thread successfully (ID: ${res.postId})`);
      setMessage("");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h3 style={{ margin: 0 }}>Threads Integration</h3>
          <Pill tone={state.status === "connected" ? "ok" : state.status === "qr_ready" ? "warn" : "muted"}>
            {STATUS_LABEL[state.status] || state.status}
          </Pill>
        </div>
        {state.status === "connected" && (
          <button className="btn secondary" onClick={() => void disconnect()} disabled={busy}>Disconnect</button>
        )}
      </div>

      {state.status === "connected" ? (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <p style={{ margin: 0 }}>Connected as <b>@{state.username || state.userId || "threads_user"}</b></p>
          <form onSubmit={send} style={{ display: "grid", gap: 8 }}>
            <label style={{ display: "grid", gap: 4, fontSize: "0.85rem" }}>
              Publish Test Thread
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={500}
                placeholder="Write a thread up to 500 characters..."
                style={{ minHeight: 60, padding: 8, borderRadius: 6, border: "1px solid var(--line)" }}
              />
            </label>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>{message.length}/500</span>
              <button className="btn primary" type="submit" disabled={busy || !message.trim()}>Publish Thread</button>
            </div>
          </form>
          {result && <div style={{ fontSize: "0.85rem", color: "var(--ok)", fontWeight: 500 }}>{result}</div>}
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div className="card" style={{ display: "grid", gap: 10 }}>
            <h4 style={{ margin: 0 }}>Connect with Access Token or App ID</h4>
            <label style={{ display: "grid", gap: 3, fontSize: "0.82rem" }}>
              Meta App ID (for OAuth QR)
              <input value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="e.g. 123456789" style={{ padding: 6, borderRadius: 5, border: "1px solid var(--line)" }} />
            </label>
            <label style={{ display: "grid", gap: 3, fontSize: "0.82rem" }}>
              Meta App Secret
              <input type="password" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder="App secret" style={{ padding: 6, borderRadius: 5, border: "1px solid var(--line)" }} />
            </label>
            <label style={{ display: "grid", gap: 3, fontSize: "0.82rem" }}>
              Threads Access Token (Direct)
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Threads user access token" style={{ padding: 6, borderRadius: 5, border: "1px solid var(--line)" }} />
            </label>
            <button className="btn primary" onClick={() => void connect()} disabled={busy || (!token.trim() && !appId.trim())}>
              {appId.trim() ? "Generate QR Login" : "Connect Token"}
            </button>
            {state.error && <div style={{ color: "var(--danger)", fontSize: "0.82rem" }}>{state.error}</div>}
          </div>

          <div className="card" style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", gap: 12 }}>
            <h4 style={{ margin: 0 }}>QR Authorization</h4>
            {state.qr ? (
              <>
                <img src={state.qr} alt="Threads QR login" style={{ width: 180, height: 180, borderRadius: 8, background: "#fff", padding: 6 }} />
                <a href={state.link} target="_blank" rel="noreferrer" className="btn secondary" style={{ fontSize: "0.82rem" }}>Open Authorization Page</a>
              </>
            ) : (
              <p style={{ color: "var(--muted)", fontSize: "0.85rem", margin: 0 }}>Enter your Meta App ID to generate a QR login code and authorization link.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
