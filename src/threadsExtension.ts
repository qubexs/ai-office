import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import qrcode from "qrcode";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { seal } from "./secrets.js";

const DEFAULT_API_BASE = "https://graph.threads.net/v1.0";

interface ThreadsExtensionRow {
  id: number;
  token: string;
  config: string;
  active: number;
}

interface ThreadsConfig {
  appId?: string;
  appSecret?: string;
  userId?: string;
  username?: string;
  accessToken?: string;
  apiBase?: string;
  authUrl?: string;
  tokenUrl?: string;
  [key: string]: unknown;
}

function base64url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Threads Extension Router:
 * - Direct token config or OAuth2 / QR pairing
 * - Status reporting
 * - Channel posting test endpoint
 */
export function createThreadsExtensionRouter(db?: Db, config?: Config) {
  const router = Router();

  let status = "disconnected"; // disconnected | initializing | qr_ready | connected
  let qrCodeData = "";
  let authLink = "";
  let userId = "";
  let username = "";
  let error = "";
  let pendingState = "";
  let pendingVerifier = "";

  async function getExt(): Promise<ThreadsExtensionRow | undefined> {
    if (!db) return undefined;
    const [row] = await rows<ThreadsExtensionRow>(db,
      "SELECT id,token,config,active FROM extensions WHERE key='threads'");
    return row;
  }

  async function readExtConfig(): Promise<ThreadsConfig> {
    const ext = await getExt();
    if (!ext) return {};
    try {
      const parsed: unknown = JSON.parse(ext.config || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as ThreadsConfig)
        : {};
    } catch {
      return {};
    }
  }

  async function updateExtConfig(patch: Partial<ThreadsConfig>) {
    if (!db) return;
    const ext = await getExt();
    if (!ext) return;
    const next = { ...(await readExtConfig()), ...patch };
    await exec(db, "UPDATE extensions SET config=?, updated_at=datetime('now') WHERE id=?",
      [seal(JSON.stringify(next)), ext.id]);
  }

  async function setSetting(name: string, value: string) {
    if (!db) return;
    await exec(db,
      "INSERT INTO settings(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      [name, value]);
  }

  async function resolveCredentials(): Promise<{ token: string; userId: string; apiBase: string }> {
    const cfg = await readExtConfig();
    const token = config?.THREADS_ACCESS_TOKEN || (await getExt())?.token || cfg.accessToken || "";
    const uid = config?.THREADS_USER_ID || cfg.userId || "";
    const apiBase = (cfg.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
    return { token: token.trim(), userId: uid.trim(), apiBase };
  }

  async function verifyAccount(token: string, uId: string, apiBase: string): Promise<{ id: string; username: string }> {
    const target = uId || "me";
    const res = await fetch(`${apiBase}/${encodeURIComponent(target)}?fields=id,username&access_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Threads API error (${res.status})`);
    }
    return {
      id: String(data?.id || uId || "me"),
      username: String(data?.username || "threads_user"),
    };
  }

  // Auto-reconnect previously linked state on startup
  async function autoReconnect() {
    if (!db || !config || config.NODE_ENV === "test") return;
    try {
      const [linked] = await rows<{ value: string }>(db,
        "SELECT value FROM settings WHERE name='threads_linked'");
      if (linked?.value !== "1") return;
      const creds = await resolveCredentials();
      if (!creds.token) return;
      const info = await verifyAccount(creds.token, creds.userId, creds.apiBase);
      userId = info.id;
      username = info.username;
      status = "connected";
    } catch {
      status = "disconnected";
    }
  }
  if (db && config && config.NODE_ENV !== "test") void autoReconnect();

  router.get("/status", async (_req, res) => {
    const creds = await resolveCredentials();
    const cfg = await readExtConfig();
    res.json({
      status,
      qr: qrCodeData,
      link: authLink,
      userId: userId || creds.userId,
      username: username || cfg.username || "",
      tokenSet: Boolean(creds.token),
      appIdSet: Boolean(cfg.appId),
      error,
    });
  });

  router.post("/connect", async (req, res) => {
    try {
      const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
      const rawUserId = typeof req.body?.userId === "string" ? req.body.userId.trim() : "";
      const rawAppId = typeof req.body?.appId === "string" ? req.body.appId.trim() : "";
      const rawAppSecret = typeof req.body?.appSecret === "string" ? req.body.appSecret.trim() : "";

      if (rawAppId || rawAppSecret) {
        await updateExtConfig({
          ...(rawAppId ? { appId: rawAppId } : {}),
          ...(rawAppSecret ? { appSecret: rawAppSecret } : {}),
        });
      }

      if (rawToken) {
        const cfg = await readExtConfig();
        const base = (cfg.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
        const verified = await verifyAccount(rawToken, rawUserId || cfg.userId || "me", base);
        const ext = await getExt();
        if (ext) {
          await exec(db!, "UPDATE extensions SET token=?, active=1, updated_at=datetime('now') WHERE id=?",
            [seal(rawToken), ext.id]);
        }
        await updateExtConfig({
          userId: verified.id,
          username: verified.username,
          accessToken: rawToken,
        });
        await setSetting("threads_linked", "1");
        userId = verified.id;
        username = verified.username;
        status = "connected";
        qrCodeData = "";
        authLink = "";
        error = "";
        res.json({ ok: true, status, userId, username });
        return;
      }

      // Check if credentials are ready
      const creds = await resolveCredentials();
      const cfg = await readExtConfig();
      if (creds.token && (creds.userId || status === "connected")) {
        const verified = await verifyAccount(creds.token, creds.userId, creds.apiBase);
        userId = verified.id;
        username = verified.username;
        status = "connected";
        await setSetting("threads_linked", "1");
        res.json({ ok: true, status, userId, username });
        return;
      }

      // If App ID is available, generate OAuth / QR authorization link
      const appId = cfg.appId || config?.THREADS_USER_ID;
      const redirectUri = `${config?.APP_ORIGIN || "http://127.0.0.1:3000"}/api/threads-ext/callback`;
      if (appId) {
        status = "initializing";
        error = "";
        const verifier = base64url(randomBytes(32));
        const challenge = base64url(createHash("sha256").update(verifier).digest());
        const state = base64url(randomBytes(16));
        pendingVerifier = verifier;
        pendingState = state;

        const authBase = cfg.authUrl || "https://threads.net/oauth/authorize";
        const url = `${authBase}?client_id=${encodeURIComponent(appId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=threads_basic%2Cthreads_content_publish&response_type=code&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`;

        authLink = url;
        qrCodeData = await qrcode.toDataURL(url, { margin: 1, width: 280 });
        status = "qr_ready";
        res.json({ ok: true, status, link: authLink, qr: qrCodeData });
        return;
      }

      res.status(400).json({ error: "Threads token or Meta App ID is required to connect." });
    } catch (err) {
      status = "disconnected";
      error = err instanceof Error ? err.message : "Threads connection failed";
      res.status(400).json({ error });
    }
  });

  router.get("/callback", async (req, res) => {
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    if (!code || !pendingState || state !== pendingState) {
      res.status(400).send("Invalid or expired OAuth state for Threads.");
      return;
    }
    pendingState = ""; // one use only
    try {
      const cfg = await readExtConfig();
      const redirectUri = `${config?.APP_ORIGIN || "http://127.0.0.1:3000"}/api/threads-ext/callback`;
      const tokenUrl = cfg.tokenUrl || "https://graph.threads.net/oauth/access_token";

      const tokenRes = await fetch(tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.appId || "",
          client_secret: cfg.appSecret || "",
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
          code,
          code_verifier: pendingVerifier,
        }),
      });
      const data = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !data.access_token) {
        throw new Error(data?.error_message || data?.error?.message || "Failed to exchange authorization code");
      }

      const verified = await verifyAccount(data.access_token, data.user_id || "me", cfg.apiBase || DEFAULT_API_BASE);
      const ext = await getExt();
      if (ext) {
        await exec(db!, "UPDATE extensions SET token=?, active=1, updated_at=datetime('now') WHERE id=?",
          [seal(data.access_token), ext.id]);
      }
      await updateExtConfig({
        userId: verified.id,
        username: verified.username,
        accessToken: data.access_token,
      });
      await setSetting("threads_linked", "1");
      userId = verified.id;
      username = verified.username;
      status = "connected";
      qrCodeData = "";
      authLink = "";
      res.send("<html><body><h2>✅ Threads connected successfully!</h2><p>You can close this tab and return to AI Office.</p><script>window.opener?.postMessage('threads_linked','*');setTimeout(()=>window.close(),2500);</script></body></html>");
    } catch (err) {
      res.status(500).type("text/plain").send(`Authentication error: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  router.post("/disconnect", async (_req, res) => {
    status = "disconnected";
    qrCodeData = "";
    authLink = "";
    userId = "";
    username = "";
    error = "";
    await setSetting("threads_linked", "0");
    await updateExtConfig({ userId: "", username: "", accessToken: "" });
    const ext = await getExt();
    if (ext) {
      await exec(db!, "UPDATE extensions SET token='', updated_at=datetime('now') WHERE id=?", [ext.id]);
    }
    res.json({ ok: true, status });
  });

  router.post("/send", async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) {
      res.status(400).json({ error: "message is required" });
      return;
    }
    if (message.length > 500) {
      res.status(400).json({ error: "Threads posts are limited to 500 characters." });
      return;
    }
    const creds = await resolveCredentials();
    if (!creds.token || (!creds.userId && !userId)) {
      res.status(400).json({ error: "Threads is not connected yet." });
      return;
    }
    const targetUser = creds.userId || userId;
    try {
      const createRes = await fetch(`${creds.apiBase}/${encodeURIComponent(targetUser)}/threads`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          media_type: "TEXT",
          text: message,
          access_token: creds.token,
        }),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createData.id) {
        throw new Error(createData?.error?.message || "Failed to create Threads container");
      }
      const publishRes = await fetch(`${creds.apiBase}/${encodeURIComponent(targetUser)}/threads_publish`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          creation_id: createData.id,
          access_token: creds.token,
        }),
      });
      const publishData = await publishRes.json().catch(() => ({}));
      if (!publishRes.ok) {
        throw new Error(publishData?.error?.message || "Failed to publish Threads post");
      }
      res.json({ ok: true, postId: publishData.id || createData.id });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to publish Threads post" });
    }
  });

  return router;
}
