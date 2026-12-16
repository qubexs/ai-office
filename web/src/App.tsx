import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type DashboardData, type Level, type Me } from "./api";
import { Accounting } from "./pages/Accounting";
import { Actions } from "./pages/Actions";
import { Agents } from "./pages/Agents";
import { Building } from "./pages/Building";
import { Cases } from "./pages/Cases";
import { Dashboard } from "./pages/Dashboard";
import { PurchaseOrders } from "./pages/PurchaseOrders";
import { Reports } from "./pages/Reports";
import { Runtime } from "./pages/Runtime";
import { WhatsApp } from "./pages/WhatsApp";
import { sentence } from "./ui";
import { useData, useList } from "./useList";

export type Report = (error: unknown) => void;
const PAGES = { building: "Building", dashboard: "Dashboard", runtime: "Runtime & nodes", approvals: "Approvals", problems: "Problems",
  cases: "Cases", agents: "Agents", reports: "Reports & KPIs", accounting: "Accounting", orders: "Purchase orders", whatsapp: "WhatsApp" };
export type Page = keyof typeof PAGES;

export function App() {
  const [me, setMe] = useState<Me | null>();
  const load = useCallback(() => api<Me>("/me").then(setMe).catch(() => setMe(null)), []);
  useEffect(() => { void load(); }, [load]);
  if (me === undefined) return <p className="center">Loading…</p>;
  if (!me) return <Login onDone={() => void load()} />;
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
  const pages = (Object.keys(PAGES) as Page[]).filter((p) => (p !== "orders" && p !== "accounting") || me.role === "admin" || me.department === "finance" || me.department === "*");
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
          {page === "whatsapp" && <WhatsApp me={me} levels={levels} report={report} />}
        </main>
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { await api("/login", Object.fromEntries(new FormData(event.currentTarget))); onDone(); }
    catch (e) { setError(sentence((e as Error).message)); }
  }
  return <form className="card login" onSubmit={submit}>
    <div className="brand"><span className="logo" aria-hidden="true"><i /><i /><i /></span>AI Office</div>
    <label>Email<input name="email" type="email" autoComplete="username" required /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button type="submit" className="primary">Sign in</button>
  </form>;
}
