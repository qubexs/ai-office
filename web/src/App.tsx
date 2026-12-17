import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type AuthProviders, type DashboardData, type Level, type Me } from "./api";
import { Accounting } from "./pages/Accounting";
import { Actions } from "./pages/Actions";
import { Agents } from "./pages/Agents";
import { Building } from "./pages/Building";
import { Cases } from "./pages/Cases";
import { Dashboard } from "./pages/Dashboard";
import { PurchaseOrders } from "./pages/PurchaseOrders";
import { Reports } from "./pages/Reports";
import { Runtime } from "./pages/Runtime";
import { Settings } from "./pages/Settings";
import { Usage } from "./pages/Usage";
import { WhatsApp as SocialMedia } from "./pages/WhatsApp";
import { sentence } from "./ui";
import { useData, useList } from "./useList";

export type Report = (error: unknown) => void;
const PAGES = { building: "Building", dashboard: "Dashboard", runtime: "Runtime & nodes", approvals: "Approvals", problems: "Problems",
  cases: "Cases", agents: "Agents", reports: "Reports & KPIs", accounting: "Accounting", orders: "Purchase orders", social: "Social media",
  usage: "AI usage & cost", settings: "Settings" };
export type Page = keyof typeof PAGES;

export function App() {
  const [me, setMe] = useState<Me | null>();
  const load = useCallback(() => api<Me>("/me").then((user) => {
    setMe(user);
    const url = new URL(location.href);
    if (url.searchParams.has("authError")) {
      url.searchParams.delete("authError");
      history.replaceState(null, "", url);
    }
  }).catch(() => setMe(null)), []);
  useEffect(() => { void load(); }, [load]);
  const done = useCallback(() => { void load(); }, [load]);
  if (me === undefined) return <p className="center">Loading…</p>;
  const qr = new URLSearchParams(location.search).get("qr");
  if (!me) return <Login onDone={done} />;
  if (qr) return <QrApprove me={me} ticket={qr} />;
  return <Office me={me} reload={load} />;
}

/** The address bar holds the page, level and project (#building/2/15), so refresh and back work. */
function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1));
  useEffect(() => {
    const change = () => setHash(location.hash.slice(1));
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  return hash.split("/");
}

function Office({ me, reload }: { me: Me; reload: () => void }) {
  const [first, levelCode, projectId] = useHash();
  const page: Page = first && first in PAGES ? (first as Page) : "building";
  const [error, setError] = useState("");
  const report: Report = useCallback((e) => {
    setError(sentence(e instanceof Error ? e.message : String(e)));
    reload();
  }, [reload]);
  useEffect(() => { setError(""); }, [page, levelCode, projectId]);

  const [levels, reloadLevels] = useList<Level>("/org", report);
  const [summary] = useData<DashboardData>("/dashboard", report);
  const go = (to: Page) => { location.hash = to; };
  const pages = (Object.keys(PAGES) as Page[]).filter((p) => {
    // AI usage, cost and server settings are for admins. Finance keeps accounting and purchase orders.
    if (p === "settings" || p === "usage") return me.role === "admin";
    if (p === "orders" || p === "accounting") return me.role === "admin" || me.department === "finance" || me.department === "*";
    return true;
  });
  const count: Partial<Record<Page, number>> = { approvals: summary?.pending, problems: summary?.problems };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="logo" aria-hidden="true"><i /><i /><i /></span>AI Office</div>
        <nav aria-label="Main">
          {pages.map((p) => (
            <a key={p} href={`#${p}`} aria-current={p === page ? "page" : undefined}>
              {PAGES[p]}
              {!!count[p] && <span className="count">{count[p]}</span>}
            </a>
          ))}
        </nav>
        <div className="account">
          <strong>{me.email}</strong>
          <span>{sentence(me.role)}{me.floor !== "*" && ` · ${me.floor}`}</span>
          <button onClick={() => api("/logout", {}).then(reload, report)}>Sign out</button>
        </div>
      </aside>
      <div className="content">
        <header className="topbar">
          <h1>{PAGES[page]}</h1>
          <div className="status">
            <span className={`dot ${me.stopped ? "off" : ""}`} />{me.stopped ? "Agents stopped" : "Agents running"}
            {me.role === "admin" && (
              <button className={me.stopped ? "primary" : "danger"} onClick={() => api("/stop", { stopped: !me.stopped }).then(reload, report)}>
                {me.stopped ? "Resume agents" : "Stop all agents"}
              </button>
            )}
          </div>
        </header>
        <main>
          {me.stopped && <p className="banner">All agents are stopped. New work waits until an admin resumes them.</p>}
          {error && <p role="alert" className="banner error">{error}</p>}
          {page === "building" && <Building me={me} levels={levels} reload={reloadLevels} levelCode={levelCode} projectId={projectId} report={report} />}
          {page === "dashboard" && <Dashboard levels={levels} report={report} onNavigate={go} />}
          {page === "runtime" && <Runtime report={report} />}
          {page === "approvals" && <Actions key="p" view="pending" me={me} levels={levels} report={report} />}
          {page === "problems" && <Actions key="x" view="problems" me={me} levels={levels} report={report} />}
          {page === "cases" && <Cases me={me} levels={levels} report={report} />}
          {page === "agents" && <Agents me={me} levels={levels} report={report} />}
          {page === "reports" && <Reports levels={levels} report={report} />}
          {page === "accounting" && <Accounting report={report} />}
          {page === "orders" && <PurchaseOrders me={me} report={report} />}
          {page === "social" && <SocialMedia me={me} levels={levels} report={report} />}
          {page === "usage" && <Usage report={report} />}
          {page === "settings" && <Settings report={report} />}
        </main>
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState(() => new URLSearchParams(location.search).get("authError") ?? "");
  const [tab, setTab] = useState<"password" | "qr">("password");
  const [providers, setProviders] = useState<AuthProviders>();

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/providers").then((res) => res.json()).then((data: AuthProviders) => {
      if (alive) setProviders(data);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { await api("/login", Object.fromEntries(new FormData(event.currentTarget))); onDone(); }
    catch (e) { setError(sentence((e as Error).message)); }
  }

  return <div className="card login auth-card">
    <div className="brand"><span className="logo" aria-hidden="true"><i /><i /><i /></span>AI Office</div>
    <div className="auth-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === "password"} className={tab === "password" ? "on" : ""} onClick={() => setTab("password")}>Password</button>
      <button type="button" role="tab" aria-selected={tab === "qr"} className={tab === "qr" ? "on" : ""} onClick={() => setTab("qr")}>QR code</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {tab === "password" ? (
      <form onSubmit={submit} className="auth-form">
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button type="submit" className="primary">Sign in</button>
      </form>
    ) : (
      <QrLogin onDone={onDone} report={(e) => setError(sentence(e instanceof Error ? e.message : String(e)))} />
    )}
    {!!providers?.oauth.length && (
      <div className="auth-sso">
        <span className="auth-or">or continue with</span>
        <div className="provider-list">
          {providers.oauth.map((provider) => (
            <a key={provider.id} className="provider-btn" href={`/api/auth/oauth/${provider.id}/start`}>
              <i className={`provider-dot ${provider.id}`} />{provider.label}
            </a>
          ))}
        </div>
      </div>
    )}
    <p className="hint auth-hint">Password, QR approval and single sign-on all use the same office account.</p>
  </div>;
}

interface QrData { ticket: string; url: string; svg: string; expiresIn: number }

function QrLogin({ onDone, report }: { onDone: () => void; report: (error: unknown) => void }) {
  const [qr, setQr] = useState<QrData>();
  const [status, setStatus] = useState<"loading" | "pending" | "approved" | "expired" | "error">("loading");
  const [error, setError] = useState("");

  async function start() {
    setStatus("loading");
    setError("");
    try {
      const data = await api<QrData>("/auth/qr/start", {});
      setQr(data);
      setStatus("pending");
    } catch (e) {
      setStatus("error");
      setError(sentence(e instanceof Error ? e.message : String(e)));
    }
  }

  useEffect(() => { void start(); }, []);
  useEffect(() => {
    if (!qr || status !== "pending") return;
    let alive = true;
    let timer = 0;
    const poll = async () => {
      try {
        const res = await api<{ status: string }>("/auth/qr/poll", { ticket: qr.ticket });
        if (!alive) return;
        if (res.status === "approved") { setStatus("approved"); onDone(); return; }
        if (res.status === "expired") { setStatus("expired"); return; }
        timer = window.setTimeout(poll, 2000);
      } catch (e) {
        if (!alive) return;
        setStatus("error");
        setError(sentence(e instanceof Error ? e.message : String(e)));
        report(e);
      }
    };
    timer = window.setTimeout(poll, 1500);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [qr, status, onDone, report]);

  if (status === "loading" || !qr) return <p className="muted auth-panel">Creating a sign-in code…</p>;
  if (status === "approved") return <p className="qr-approved auth-panel">Approved. Signing you in…</p>;
  if (status === "expired" || status === "error") return (
    <div className="auth-panel qr-panel">
      <p>{error || "This QR code expired."}</p>
      <button type="button" className="primary" onClick={() => void start()}>Show a new code</button>
    </div>
  );
  return (
    <div className="auth-panel qr-panel">
      <div className="qr-box" dangerouslySetInnerHTML={{ __html: qr.svg }} />
      <p>Scan this code with your phone camera while signed in to AI Office on that phone, then tap <strong>Approve sign-in</strong>.</p>
      <a className="qr-link" href={qr.url} target="_blank" rel="noreferrer">Open approval on this device</a>
      <small className="muted">The code expires in {Math.round(qr.expiresIn / 60)} minutes. <button type="button" className="link-btn" onClick={() => void start()}>New code</button></small>
    </div>
  );
}

function QrApprove({ me, ticket }: { me: Me; ticket: string }) {
  const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
  const [error, setError] = useState("");

  const close = () => {
    const url = new URL(location.href);
    url.searchParams.delete("qr");
    history.replaceState(null, "", url);
    location.reload();
  };
  async function approve() {
    setState("busy");
    setError("");
    try { await api("/auth/qr/approve", { ticket }); setState("done"); }
    catch (e) { setError(sentence(e instanceof Error ? e.message : String(e))); setState("error"); }
  }

  return <div className="card login qr-approve">
    <div className="brand"><span className="logo" aria-hidden="true"><i /><i /><i /></span>AI Office</div>
    {state === "done" ? (
      <>
        <h2>Sign-in approved</h2>
        <p>You can close this page. The other browser is now signed in as <strong>{me.email}</strong>.</p>
        <button className="primary" onClick={close}>Continue to AI Office</button>
      </>
    ) : (
      <>
        <h2>Approve sign-in?</h2>
        <p>A browser is asking to sign in as <strong>{me.email}</strong>.</p>
        <p className="hint">Only approve if you just opened AI Office on your computer. This code works once.</p>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button type="button" className="primary" disabled={state === "busy"} onClick={() => void approve()}>{state === "busy" ? "Approving…" : "Approve sign-in"}</button>
        </div>
      </>
    )}
  </div>;
}

