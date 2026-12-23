import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import qrcode from "qrcode";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { seal } from "./secrets.js";

const DEFAULT_API_BASE = "https://api.x.com/2";

interface XExtensionRow {
  id: number;
  token: string;
  config: string;
  active: number;
}

interface XConfig {
  clientId?: string;
  clientSecret?: string;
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
     * X / Twitter Extension Router:
     * - Direct token config or OAuth2 PKCE / QR pairing
     * - Status reporting
     * - Tweet posting test endpoint
     */
export function createXExtensionRouter(db?: Db, config?: Config) {
  const router = Router();

  let status = "disconnected"; // disconnected | initializing | qr_ready | connected
  let qrCodeData = "";
  let authLink = "";
  let userId = "";
  let username = "";
  let error = "";
  let pendingState = "";
  let pendingVerifier = "";

  async function getExt(): Promise<XExtensionRow | undefined> {
    if (!db) return undefined;
    const [row] = await rows<XExtensionRow>(db,
      "SELECT id,token,config,active FROM extensions WHERE key='x'");
    return row;
  }

  async function readExtConfig(): Promise<XConfig> {
    const ext = await getExt();
    if (!ext) return {};
    try {
      const parsed: unknown = JSON.parse(ext.config || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as XConfig)
        : {};
    } catch {
      return {};
    }
  }

  async function updateExtConfig(patch: Partial<XConfig>) {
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
    const token = config?.X_ACCESS_TOKEN || (await getExt())?.token || cfg.accessToken || "";
    const uid = config?.X_USER_ID || cfg.userId || "";
    const apiBase = (cfg.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
    return { token: token.trim(), userId: uid.trim(), apiBase };
  }

  async function verifyAccount(token: string, apiBase: string): Promise<{ id: string; username: string }> {
    const res = await fetch(`${apiBase}/users/me`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.detail || data?.error?.message || `X API error (${res.status})`);
    }
    const userData = data?.data || data;
    return {
      id: String(userData?.id || "me"),
      username: String(userData?.username || "x_user"),
    };
  }

  // Auto-reconnect previously linked state on startup
  async function autoReconnect() {
    if (!db || !config || config.NODE_ENV === "test") return;
    try {
      const [linked] = await rows<{ value: string }>(db,
        "SELECT value FROM settings WHERE name='x_linked'");
      if (linked?.value !== "1") return;
      const creds = await resolveCredentials();
      if (!creds.token) return;
      const info = await verifyAccount(creds.token, creds.apiBase);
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
      clientIdSet: Boolean(cfg.clientId),
      error,
    });
  });

  router.post("/connect", async (req, res) => {
    try {
      const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
      const rawClientId = typeof req.body?.clientId === "string" ? req.body.clientId.trim() : "";
      const rawClientSecret = typeof req.body?.clientSecret === "string" ? req.body.clientSecret.trim() : "";

      if (rawClientId || rawClientSecret) {
        await updateExtConfig({
          ...(rawClientId ? { clientId: rawClientId } : {}),
          ...(rawClientSecret ? { clientSecret: rawClientSecret } : {}),
        });
      }

      if (rawToken) {
        const cfg = await readExtConfig();
        const base = (cfg.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
        const verified = await verifyAccount(rawToken, base);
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
        await setSetting("x_linked", "1");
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
      if (creds.token && status === "connected") {
        const verified = await verifyAccount(creds.token, creds.apiBase);
        userId = verified.id;
        username = verified.username;
        status = "connected";
        await setSetting("x_linked", "1");
        res.json({ ok: true, status, userId, username });
        return;
      }

      // If Client ID is available, generate OAuth2 PKCE / QR authorization link
      const clientId = cfg.clientId || config?.X_CLIENT_ID;
      const redirectUri = `${config?.APP_ORIGIN || "http://127.0.0.1:3000"}/api/x-ext/callback`;
      if (clientId) {
        status = "initializing";
        error = "";
        const verifier = base64url(randomBytes(32));
        const challenge = base64url(createHash("sha256").update(verifier).digest());
        const state = base64url(randomBytes(16));
        pendingVerifier = verifier;
        pendingState = state;

        const authBase = cfg.authUrl || "https://twitter.com/i/oauth2/authorize";
        const url = `${authBase}?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=tweet.read%20tweet.write%20users.read%20offline.access&response_type=code&state=${state}&code_challenge=${challenge}&code_challenge_method=S256`;

        authLink = url;
        qrCodeData = await qrcode.toDataURL(url, { margin: 1, width: 280 });
        status = "qr_ready";
        res.json({ ok: true, status, link: authLink, qr: qrCodeData });
        return;
      }

      res.status(400).json({ error: "X (Twitter) Bearer token or OAuth2 Client ID is required to connect." });
    } catch (err) {
      status = "disconnected";
      error = err instanceof Error ? err.message : "X connection failed";
      res.status(400).json({ error });
    }
  });

  router.get("/callback", async (req, res) => {
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    if (!code || !pendingState || state !== pendingState) {
      res.status(400).send("Invalid or expired OAuth state for X.");
      return;
    }
    pendingState = ""; // one use only
    try {
      const cfg = await readExtConfig();
      const redirectUri = `${config?.APP_ORIGIN || "http://127.0.0.1:3000"}/api/x-ext/callback`;
      const tokenUrl = cfg.tokenUrl || "https://api.x.com/2/oauth2/token";

      const authHeader = cfg.clientSecret && cfg.clientId
        ? `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64")}`
        : undefined;

      const tokenRes = await fetch(tokenUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          ...(authHeader ? { authorization: authHeader } : {}),
        },
        body: new URLSearchParams({
          client_id: cfg.clientId || "",
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
          code,
          code_verifier: pendingVerifier,
        }),
      });
      const data = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !data.access_token) {
        throw new Error(data?.error_description || data?.error || "Failed to exchange authorization code for X");
      }

      const verified = await verifyAccount(data.access_token, cfg.apiBase || DEFAULT_API_BASE);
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
      await setSetting("x_linked", "1");
      userId = verified.id;
      username = verified.username;
      status = "connected";
      qrCodeData = "";
      authLink = "";
      res.send("<html><body><h2>✅ X (Twitter) connected successfully!</h2><p>You can close this tab and return to AI Office.</p><script>window.opener?.postMessage('x_linked','*');setTimeout(()=>window.close(),2500);</script></body></html>");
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
    await setSetting("x_linked", "0");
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
    if (message.length > 280) {
      res.status(400).json({ error: "Tweets are limited to 280 characters." });
      return;
    }
    const creds = await resolveCredentials();
    if (!creds.token) {
      res.status(400).json({ error: "X is not connected yet." });
      return;
    }
    try {
      const tweetRes = await fetch(`${creds.apiBase}/tweets`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${creds.token}`,
        },
        body: JSON.stringify({ text: message }),
      });
      const tweetData = await tweetRes.json().catch(() => ({}));
      if (!tweetRes.ok || !tweetData?.data?.id) {
        throw new Error(tweetData?.detail || tweetData?.error?.message || "Failed to post tweet");
      }
      res.json({ ok: true, postId: tweetData.data.id });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to post tweet" });
    }
  });

  return router;
}
