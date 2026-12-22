import { useState, useRef, useEffect } from "react";
import { api, type AdminChannel, type AIProvider, type ExtensionModule, type OfficeUser, type SettingsData } from "../api";
import type { Report } from "../App";
import { AI_PROVIDER_PRESETS, type AIProviderPreset } from "../aiProviderPresets";
import { EXTENSION_PRESETS, type ExtensionPreset } from "../extensionPresets";
import { SOCIAL_PRESETS as PRESETS } from "../socialPresets";
import { Modal, Pill, sentence } from "../ui";
import { WhatsAppQRLogin } from "./WhatsAppQR";
import { TelegramQRLogin } from "./TelegramQR";
import { DiscordQRLogin } from "./DiscordQR";
import { ThreadsQRLogin } from "./ThreadsQR";
import { XQRLogin } from "./XQR";
import { LinkedInQRLogin } from "./LinkedInQR";
import { ExtensionConnect } from "./ExtensionConnect";
import { useData, useList } from "../useList";

type SettingsTab = "ai" | "social" | "integrations" | "users" | "general" | "advanced";

function Status({ ok, label }: { ok: boolean; label: string }) {
  return <Pill tone={ok ? "ok" : "idle"}>{label}: {ok ? "ready" : "not set"}</Pill>;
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

function UserDialog({ user, onClose, done }: {
  user?: OfficeUser; onClose: () => void; done: () => void;
}) {
  const [busy, setBusy] = useState(false);
  async function submit(f: FormData) {
    setBusy(true);
    try {
      await api(user ? `/users/${user.id}` : "/users", {
        email: f.get("email"),
        role: f.get("role"),
        department: f.get("department"),
        floor: f.get("floor"),
        active: f.has("active"),
        ...(f.get("password") ? { password: f.get("password") } : {}),
      });
      done();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!user || !confirm(`Delete user ${user.email}?`)) return;
    setBusy(true);
    try {
      await api(`/users/${user.id}/delete`, {});
      done();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={user ? `Manage user ${user.email}` : "Add new user"} submit={user ? "Save changes" : "Create user"}
      onClose={onClose} onSubmit={submit}>
      {user && (
        <div style={{ marginBottom: "12px", display: "flex", justifyContent: "flex-end" }}>
          <button type="button" onClick={remove} style={{ background: "#fee2e2", color: "#991b1b", border: "1px solid #fca5a5" }}>Delete user</button>
        </div>
      )}
      <label>Email<input name="email" type="email" defaultValue={user?.email ?? ""} required disabled={Boolean(user)} placeholder="user@example.com" /></label>
      <label>Password{user && <small className="hint">Leave blank to keep current password</small>}
        <input name="password" type="password" required={!user} placeholder={user ? "New password (optional)" : "Secure password"} /></label>
      <label>Role
        <select name="role" defaultValue={user?.role ?? "staff"}>
          <option value="admin">Admin (Full office access)</option>
          <option value="approver">Approver (Department approvals &amp; tasks)</option>
          <option value="staff">Staff (Limited scope &amp; tasks)</option>
        </select>
      </label>
      <label>Department key<input name="department" defaultValue={user?.department ?? "finance"} required placeholder="finance, sales, etc. or * for all" /></label>
      <label>Floor / location level<input name="floor" defaultValue={user?.floor ?? "*"} required placeholder="* for all locations, or floor code" /></label>
      <label className="check"><input type="checkbox" name="active" defaultChecked={user ? user.active : true} />Active account</label>
    </Modal>
  );
}

const TABS: { key: SettingsTab; label: string; sub: string }[] = [
  { key: "ai", label: "AI Providers", sub: "Models & routing" },
  { key: "social", label: "Social Media", sub: "Channels & platforms" },
  { key: "integrations", label: "Extensions", sub: "Modules, mail & webhooks" },
  { key: "users", label: "Users & Roles", sub: "Office staff & access" },
  { key: "general", label: "General", sub: "Office & sign-in" },
  { key: "advanced", label: "Advanced", sub: "System & limits" },
];

const SETTINGS_TABS: SettingsTab[] = ["ai", "social", "integrations", "users", "general", "advanced"];

function initialSettingsTab(): SettingsTab {
  const hashParts = location.hash.replace(/^#/, "").split("/");
  const fromHash = hashParts[0] === "settings" ? hashParts[1] : undefined;
  const fromQuery = new URLSearchParams(location.search).get("tab");
  const raw = (fromQuery ?? fromHash ?? "").toLowerCase();
  if (raw === "extensions" || raw === "extension" || raw === "modules") return "integrations";
  if (raw === "providers" || raw === "ai-providers") return "ai";
  if (raw === "users" || raw === "staff") return "users";
  const match = SETTINGS_TABS.find((t) => t === raw);
  return match ?? "ai";
}

export function Settings({ report }: { report: Report }) {
  const [tab, setTabState] = useState<SettingsTab>(initialSettingsTab);
  const setTab = (next: SettingsTab) => {
    setTabState(next);
    const base = location.hash.replace(/^#/, "").split("/")[0] || "settings";
    history.replaceState(null, "", `#${base}/${next}`);
  };
  const [data, reload] = useData<SettingsData>("/settings", report);
  const [dialog, setDialog] = useState<{ channel?: AdminChannel; preset?: (typeof PRESETS)[number] }>();
  const [userDialog, setUserDialog] = useState<{ user?: OfficeUser }>();
  const [tested, setTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [aiProviders, reloadAiProviders] = useList<AIProvider>("/ai-providers", report);
  const [aiDialog, setAiDialog] = useState<{ provider?: AIProvider; preset?: AIProviderPreset }>();
  const [aiTested, setAiTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [extensions, reloadExtensions] = useList<ExtensionModule>("/extensions", report);
  const [extDialog, setExtDialog] = useState<{ module?: ExtensionModule; preset?: ExtensionPreset }>();
  const [extTested, setExtTested] = useState<Record<number, { ok: boolean; text: string }>>({});
  const [extView, setExtView] = useState<ExtensionModule>();
  const [extQuery, setExtQuery] = useState("");
  const [extFilter, setExtFilter] = useState<"all" | "active" | "inactive">("all");
  const [extNotice, setExtNotice] = useState("");
  const [extUploading, setExtUploading] = useState(false);
  const [extBusy, setExtBusy] = useState<number | null>(null);
  const [qrExtension, setQrExtension] = useState<ExtensionModule | null>(null);

  if (!data) return <p>Loading settings…</p>;

  return (
    <div className="settings-page">
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={`settings-tab ${tab === t.key ? "on" : ""}`} onClick={() => setTab(t.key)}>
            <strong>{t.label}</strong>
            <small>{t.sub}</small>
          </button>
        ))}
      </div>

      {tab === "users" && (
        <section className="card table" style={{ padding: "16px" }}>
          <div className="card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
            <div>
              <h3>Office Users &amp; Roles</h3>
              <p className="hint" style={{ margin: 0 }}>Add new staff, change roles (Admin, Approver, Staff), assign departments, or deactivate accounts.</p>
            </div>
            <button className="primary" onClick={() => setUserDialog({})}>Add user</button>
          </div>
          <table>
            <thead>
              <tr><th>Email</th><th>Role</th><th>Department</th><th>Location Level</th><th>Status</th><th><span className="sr">Actions</span></th></tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.email}</strong></td>
                  <td><Pill tone={u.role === "admin" ? "ok" : u.role === "approver" ? "info" : "idle"}>{sentence(u.role)}</Pill></td>
                  <td><code>{u.department}</code></td>
                  <td><code>{u.floor}</code></td>
                  <td><Pill tone={u.active ? "ok" : "bad"}>{u.active ? "Active" : "Disabled"}</Pill></td>
                  <td className="end"><button onClick={() => setUserDialog({ user: u })}>Manage</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === "general" && (
        <div className="columns settings-columns">
          <section className="card">
            <div className="card-head"><h3>Office</h3><Pill tone="info">{data.app.environment}</Pill></div>
            <div className="status-line"><span>App origin</span><strong><code>{data.app.origin}</code></strong>
              <small>OAuth redirect URLs, QR links and webhooks are built from this address.</small></div>
            <div className="status-line"><span>Database</span><strong>{data.app.database}</strong>
              <small>SQLite file configured by <code>DATABASE_URL</code> in <code>.env</code>.</small></div>
          </section>
        </div>
      )}

      {userDialog && (
        <UserDialog user={userDialog.user} onClose={() => setUserDialog(undefined)} done={() => { setUserDialog(undefined); void reload(); }} />
      )}
    </div>
  );
}
