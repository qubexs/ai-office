import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import type { Report } from "../App";
import { Pill } from "../ui";

const STATUS_LABEL: Record<string, string> = {
  connected: "Connected",
  qr_ready: "Scan the QR code",
  initializing: "Starting web session…",
  disconnected: "Disconnected",
};

interface WebExtStatus {
  key: string;
  label: string;
  status: string;
  qr: string;
  error: string;
  username: string;
  webSupported: boolean;
  dedicated: boolean;
  loginUrl: string;
  apiFallback: string;
  notes: string;
  mode: string;
  service: string;
  linked: boolean;
  startedAt?: string | null;
  extensionActive?: boolean;
}

/**
 * Unified web-app-first QR login panel for social / messaging extensions.
 *
 * The web app session is handled by the dedicated background Node service
 * (extensionService) with a persistent Chromium profile. API / bot-token /
 * OAuth setup is shown as the fallback when the web app has no QR login.
 */
export function ExtensionConnect({ extKey, label, report, fallback }: {
  extKey: string;
  label?: string;
  report: Report;
  fallback?: ReactNode;
}) {
  const [state, setState] = useState<WebExtStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [reachable, setReachable] = useState(true);

  async function checkStatus() {
    try {
      const res = await api<WebExtStatus>(`/web-ext/${extKey}/status`);
      setState(res);
      setReachable(true);
    } catch {
      setReachable(false);
    }
  }

  useEffect(() => {
    void checkStatus();
    const interval = setInterval(() => void checkStatus(), 2500);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extKey]);

  async function connect() {
    setBusy(true);
    setLocalError("");
    try {
      await api(`/web-ext/${extKey}/connect`, {});
      await checkStatus();
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : String(error));
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    setBusy(true);
    setLocalError("");
    try {
      await api(`/web-ext/${extKey}/restart`, {});
      await checkStatus();
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : String(error));
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setLocalError("");
    try {
      await api(`/web-ext/${extKey}/disconnect`, {});
      await checkStatus();
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : String(error));
      report(error);
    } finally {
      setBusy(false);
    }
  }

  const status = state?.status ?? "disconnected";
  const tone = status === "connected" ? "ok" : status === "qr_ready" || status === "initializing" ? "warn" : "idle";
  const inactive = state?.extensionActive === false;
  const webSupported = state?.webSupported ?? true;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h3>
            {state?.label ?? label ?? extKey} QR login{" "}
            <small className="muted" style={{ fontWeight: 400 }}>· background Node service</small>
          </h3>
          <Pill tone={tone}>{STATUS_LABEL[status] ?? status}</Pill>
        </div>
        <p className="hint">
          {state?.notes ?? "Preferred: link the real web app by scanning a QR code. The session runs in its own background Node service with a persistent browser profile. If the web app has no QR login, the API / webhook fallback below is used."}
        </p>

        <div className="status-flags" style={{ marginTop: 10 }}>
          <Pill tone={webSupported ? "ok" : "idle"}>
            {webSupported ? "Web app (QR) preferred" : "Web QR not available"}
          </Pill>
          <Pill tone="info">API fallback: {state?.apiFallback ?? "loading…"}</Pill>
          {state?.service && <Pill tone="info">Service: {state.service}</Pill>}
        </div>

        {!reachable && (
          <p className="error" style={{ marginTop: 10 }}>
            Background extension service is starting or not reachable. It starts automatically with the server
            (or run <code>npm run extensions</code>).
          </p>
        )}

        {inactive && (
          <p className="error" style={{ marginTop: 10 }}>
            This extension is currently <strong>inactive</strong>. Switch it ON in Settings → Integrations to enable QR login and sessions.
          </p>
        )}

        {webSupported ? (
          <>
            {status === "connected" && (
              <p className="ok-text" style={{ marginTop: 12 }}>
                <strong>Connected</strong>{state?.username ? ` as ${state.username}` : ""}. The web-app session is kept alive in the background service.
              </p>
            )}

            {status !== "connected" && (
              <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void connect()}
                  disabled={busy || inactive || status === "initializing" || status === "qr_ready"}
                >
                  {busy ? "Starting web app…" : "Connect with QR code"}
                </button>
                {(status === "qr_ready" || status === "initializing") && (
                  <button type="button" onClick={() => void restart()} disabled={busy || inactive}>
                    {busy ? "Refreshing…" : "New QR code"}
                  </button>
                )}
                {status === "disconnected" && state?.startedAt && (
                  <button type="button" onClick={() => void disconnect()} disabled={busy || inactive}>
                    Clear session
                  </button>
                )}
              </div>
            )}

            {status === "connected" && (
              <div className="row" style={{ gap: 8, marginTop: 12 }}>
                <button type="button" onClick={() => void disconnect()} disabled={busy}>
                  {busy ? "Disconnecting…" : "Disconnect"}
                </button>
              </div>
            )}

            {state?.qr && status === "qr_ready" && (
              <div style={{ marginTop: 14, textAlign: "center", background: "#fff", color: "#132140", padding: 16, borderRadius: 8, display: "inline-block" }}>
                <img src={state.qr} alt={`${state.label} QR code`} style={{ width: 240, height: 240, imageRendering: "pixelated" }} />
                <p className="hint" style={{ margin: "8px 0 0" }}>
                  Scan with the {state.label} mobile app. The linked web session stays open in the background service.
                </p>
                <p className="hint" style={{ margin: "4px 0 0" }}>
                  <a href={state.loginUrl} target="_blank" rel="noreferrer">Open {state.label} web login</a>
                </p>
              </div>
            )}

            {(state?.error || localError) && (
              <p className="error" style={{ marginTop: 10 }}>
                {localError || state?.error}
              </p>
            )}
          </>
        ) : (
          <p className="hint" style={{ marginTop: 12 }}>
            {state?.notes ?? `${state?.label ?? label ?? extKey} does not offer a scannable web-app QR login. Use the API / webhook fallback below.`}
          </p>
        )}
      </section>

      {fallback && (webSupported ? (
        <details className="card">
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>
            API fallback — {state?.apiFallback ?? "token / OAuth"}
          </summary>
          <div style={{ marginTop: 12 }}>{fallback}</div>
        </details>
      ) : (
        <div>{fallback}</div>
      ))}
    </div>
  );
}
