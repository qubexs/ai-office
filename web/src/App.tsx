import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type AuthProviders, type BrandingData, type DashboardData, type Level, type Me } from "./api";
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
import { Documents } from "./pages/Documents";
import { Usage } from "./pages/Usage";
import { WhatsApp as SocialMedia } from "./pages/WhatsApp";
import { sentence } from "./ui";
import { useData, useList } from "./useList";

export type Report = (error: unknown) => void;
const PAGES = { building: "Building", dashboard: "Dashboard", runtime: "Runtime & nodes", approvals: "Approvals", problems: "Problems",
  cases: "Cases", agents: "Agents", reports: "Reports & KPIs", accounting: "Accounting", orders: "Purchase orders", social: "Social media",
  usage: "AI usage & cost", documents: "Documents & files", settings: "Settings" };
export type Page = keyof typeof PAGES;

/** Menu sections, in the order people use them. A section with no visible page is hidden. */
const MENU: { title: string; pages: Page[] }[] = [
  { title: "Workspace", pages: ["dashboard", "building"] },
  { title: "Work", pages: ["approvals", "problems", "cases", "agents"] },
  { title: "Communication", pages: ["social"] },
  { title: "Finance", pages: ["accounting", "orders", "reports"] },
  { title: "System", pages: ["runtime", "usage", "documents", "settings"] },
];
const ICONS: Record<Page, string> = {
  dashboard: "M4 13h6V4H4zM14 20h6V4h-6zM4 20h6v-3H4z",
  building: "M5 21V5l7-2 7 2v16M3 21h18M9 9h2M13 9h2M9 13h2M13 13h2M10 21v-4h4v4",
  approvals: "M5 12l4.5 4.5L19 7",
  problems: "M12 4l9 16H3zM12 10v4M12 17.5v.01",
  cases: "M4 6h16M4 12h16M4 18h10",
  agents: "M12 4v3M7 7h10a2 2 0 012 2v6a2 2 0 01-2 2H7a2 2 0 01-2-2V9a2 2 0 012-2zM9.5 12v.01M14.5 12v.01M9 20h6",
  social: "M20 12a8 8 0 01-11.5 7.2L4 20l1-4.2A8 8 0 1120 12z",
  accounting: "M5 20V10M12 20V4M19 20v-7M3 20h18",
  orders: "M7 4h10l2 4v12H5V8zM5 8h14M9 12h6",
  reports: "M4 19l5-6 4 3 7-9M16 7h4v4",
  runtime: "M4 6h16v5H4zM4 13h16v5H4zM7.5 8.5v.01M7.5 15.5v.01",
  usage: "M12 3v18M16 7.5C16 6 14.2 5 12 5S8 6 8 7.7c0 4 8 2.3 8 6.5 0 1.600-1.800 2.800-4 2.800s-4-1.100-4-2.600",
  documents: "M6 3h9l3 3v15H6zM9 12h6M9 16h6M15 3v4h4",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1.200l2-1.500-2-3.400-2.300 1a7 7 0 00-2-1.200L14.300 3h-4l-.4 2.700a7 7 0 00-2 1.200l-2.300-1-2 3.400 2 1.500a7 7 0 000 2.400l-2 1.500 2 3.400 2.300-1a7 7 0 002 1.200l.4 2.700h4l.4-2.700a7 7 0 002-1.200l2.300 1 2-3.400-2-1.500c.1-.4.100-.8.100-1.200z",
};
const Icon = ({ page }: { page: Page }) => (
  <svg className="nav-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={ICONS[page]} />
  </svg>
);

function Brand({ branding }: { branding?: BrandingData }) {
  return <div className="brand">
    {branding?.officeIcon ? <img className="brand-icon" src={branding.officeIcon} alt="" /> : <span className="logo" aria-hidden="true"><i /><i /><i /></span>}
    <span>{branding?.officeName || "AI Office"}</span>
  </div>;
}

export function App() {
  const [branding, setBranding] = useState<BrandingData>();
  const [me, setMe] = useState<Me | null>();
  useEffect(() => { api<BrandingData>("/branding").then(setBranding).catch(() => undefined); }, []);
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
  const [branding, setBranding] = useState<BrandingData>();
  useEffect(() => { api<BrandingData>("/branding").then(setBranding).catch(() => undefined); }, []);
  const [first, levelCode, projectId] = useHash();
  const page: Page = first && first in PAGES ? (first as Page) : "building";
  const [error, setError] = useState("");
  const [dark, setDark] = useState(() => localStorage.getItem("ai_office_dark") === "1");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("ai_office_dark", dark ? "1" : "0");
  }, [dark]);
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
        <Brand branding={branding} />
        <nav aria-label="Main">
          {MENU.map((group) => {
            const visible = group.pages.filter((p) => pages.includes(p));
            return visible.length > 0 && (
              <section key={group.title} aria-label={group.title}>
                <h2 className="nav-title">{group.title}</h2>
                {visible.map((p) => (
                  <a key={p} href={`#${p}`} aria-current={p === page ? "page" : undefined}>
                    <Icon page={p} />
                    <span className="nav-label">{PAGES[p]}</span>
                    {!!count[p] && <span className={`count ${p}`}>{count[p]}</span>}
                  </a>
                ))}
              </section>
            );
          })}
        </nav>
        <div className="account">
          <span className="avatar" aria-hidden="true">{me.email[0]?.toUpperCase()}</span>
          <div><strong>{me.email}</strong><span>{sentence(me.role)}{me.floor !== "*" && ` · ${me.floor}`}</span></div>
          <button onClick={() => api("/logout", {}).then(reload, report)} aria-label="Sign out" title="Sign out">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9" /></svg>
          </button>
        </div>
      </aside>
      <div className="content">
        <header className="topbar">
          <h1>{PAGES[page]}</h1>
          <div className="status">
            <button type="button" className="theme-toggle" onClick={() => setDark((d) => !d)} title={dark ? "Switch to day theme" : "Switch to night theme"}>
              {dark ? "☀️ Day" : "🌙 Night"}
            </button>
            <span className={`dot ${me.stopped ? "off" : ""}`} />{me.stopped ? "Agents stopped" : "Agents running"}
            {me.role === "admin" && (
              <button className={me.stopped ? "primary" : "danger"} onClick={() => api("/stop", { stopped: !me.stopped }).then(reload, report)}>
                {me.stopped ? "Resume agents" : "Stop all agents"}
              </button>
            )}
          </div>
        </header>
        <main key={page} className="page-enter">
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
          {page === "documents" && <Documents me={me} levels={levels} report={report} />}
          {page === "settings" && <Settings report={report} />}
        </main>
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [branding, setBranding] = useState<BrandingData>();
  useEffect(() => { api<BrandingData>("/branding").then(setBranding).catch(() => undefined); }, []);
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
    <Brand branding={branding} />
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
  const [branding, setBranding] = useState<BrandingData>();
  useEffect(() => { api<BrandingData>("/branding").then(setBranding).catch(() => undefined); }, []);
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
    <Brand branding={branding} />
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

