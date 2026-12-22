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

export function WhatsAppQRLogin({ report }: { report: Report }) {
  const [status, setStatus] = useState("disconnected");
  const [qrUrl, setQrUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [result, setResult] = useState("");
  const [enabled, setEnabled] = useState(true);

  async function checkStatus() {
    try {
      const res = await api<{ status: string; qr: string; extensionActive?: boolean }>("/whatsapp-ext/status");
      setStatus(res.status);
      setQrUrl(res.qr || "");
      if (typeof res.extensionActive === "boolean") setEnabled(res.extensionActive);
    } catch {
      // keep the last known state while the server is restarting
    }
  }

  useEffect(() => {
    void checkStatus();
    const interval = setInterval(() => void checkStatus(), 3000);
    return () => clearInterval(interval);
  }, []);

  async function connect() {
    setBusy(true);
    try {
      await api("/whatsapp-ext/connect", {});
      await checkStatus();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    setBusy(true);
    setQrUrl("");
    try {
      await api("/whatsapp-ext/restart", {});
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
      await api("/whatsapp-ext/disconnect", {});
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
      await api("/whatsapp-ext/send", { phone, message });
      setResult("Message sent ✅");
      setMessage("");
    } catch (error) {
      report(error);
      setResult(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  const tone = status === "connected" ? "ok" : status === "qr_ready" || status === "initializing" ? "warn" : "idle";

  return (
    <section className="card" style={{ marginTop: 16 }}>
      <div className="card-head">
        <h3>WhatsApp QR login <small className="muted" style={{ fontWeight: 400 }}>· dedicated background service</small></h3>
        <Pill tone={tone}>{STATUS_LABEL[status] ?? status}</Pill>
      </div>
      <p className="hint">
        Link your own WhatsApp account by scanning a QR code. The linked-device session runs in the dedicated
        background Node extension service via <code>whatsapp-web.js</code> and keeps the session after a restart —
        no Meta Cloud API tokens needed.
      </p>
      {!enabled && (
        <p className="error" style={{ marginTop: 10 }}>
          This WhatsApp extension is currently <strong>inactive</strong>. Switch it ON in the Extensions list to enable QR login, incoming reports and replies.
        </p>
      )}

      <div className="columns whatsapp-top" style={{ marginTop: 14 }}>
        <div>
          <h4>1. Connect your phone</h4>
          <div className="status-flags">
            <Pill tone={status === "connected" ? "ok" : "idle"}>Session: {status === "connected" ? "linked" : "not linked"}</Pill>
          </div>
          {status !== "connected" && (
            <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="primary" onClick={() => void connect()} disabled={!enabled || busy || status === "initializing" || status === "qr_ready"}>
                {busy ? "Starting WhatsApp…" : "Generate QR code"}
              </button>
              {(status === "qr_ready" || status === "initializing") && (
                <button type="button" onClick={() => void restart()} disabled={!enabled || busy}>
                  {busy ? "Restarting…" : "New QR code"}
                </button>
              )}
            </div>
          )}
          {qrUrl && status === "qr_ready" && (
            <div style={{ marginTop: 14, textAlign: "center", background: "#fff", padding: 16, borderRadius: 8, display: "inline-block" }}>
              <img src={qrUrl} alt="WhatsApp QR code" style={{ width: 240, height: 240 }} />
              <p className="hint" style={{ margin: "8px 0 0" }}>
                WhatsApp → <strong>Settings → Linked devices → Link a device</strong>, then scan this code.
              </p>
            </div>
          )}
          {status === "connected" && (
            <>
              <p className="hint">Your WhatsApp session is linked. WhatsApp stays connected in the background and reconnects automatically.</p>
              <div style={{ marginTop: 10 }}>
                <button type="button" onClick={() => void disconnect()} disabled={busy}>
                  {busy ? "Unlinking…" : "Unlink WhatsApp"}
                </button>
              </div>
            </>
          )}
        </div>

        {status === "connected" && (
          <div>
            <h4>2. Send a message</h4>
            <form className="simulate-form" onSubmit={send}>
              <label>Phone number
                <input type="tel" placeholder="+60123456789" value={phone}
                  onChange={(e) => setPhone(e.target.value)} required minLength={5} maxLength={30} />
              </label>
              <label>Message
                <textarea rows={3} placeholder="Hello from AI Office WhatsApp!"
                  value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={4000} />
              </label>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Sending…" : "Send WhatsApp message"}
              </button>
            </form>
            {result && <p className="hint" style={{ marginTop: 8 }}>{result}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
