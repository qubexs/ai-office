import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import qrcode from "qrcode";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { seal } from "./secrets.js";

const DEFAULT_API_BASE = "https://api.linkedin.com/v2";

interface LinkedInExtensionRow {
  id: number;
  token: string;
  config: string;
  active: number;
}

interface LinkedInConfig {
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
 * LinkedIn Extension Router:
 * - Direct token config or OAuth2 / QR pairing
 * - Status reporting
 * - LinkedIn post test endpoint
 */
export function createLinkedInExtensionRouter(db?: Db, config?: Config) {
  const router = Router();

  let status = "disconnected"; // disconnected | initializing | qr_ready | connected
  let qrCodeData = "";
  let authLink = "";
  let userId = "";
  let username = "";
  let error = "";
  let pendingState = "";
  let pendingVerifier = "";

  async function getExt(): Promise<LinkedInExtensionRow | undefined> {
    if (!db) return undefined;
    const [row] = await rows<LinkedInExtensionRow>(db,
      "SELECT id,token,config,active FROM extensions WHERE key='linkedin'");
    return row;
  }

  async function readExtConfig(): Promise<LinkedInConfig> {
    const ext = await getExt();
    if (!ext) return {};
    try {
      const parsed: unknown = JSON.parse(ext.config || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as LinkedInConfig)
        : {};
    } catch {
      return {};
    }
  }

  async function updateExtConfig(patch: Partial<LinkedInConfig>) {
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
    const token = config?.LINKEDIN_ACCESS_TOKEN || (await getExt())?.token || cfg.accessToken || "";
    const uid = config?.LINKEDIN_USER_ID || cfg.userId || "";
    const apiBase = (cfg.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
    return { token: token.trim(), userId: uid.trim(), apiBase };
  }

  async function verifyAccount(token: string): Promise<{ id: string; username: string }> {
    const res = await fetch("https://api.linkedin.com/v2/userinfo", {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.message || `LinkedIn API error (${res.status})`);
    }
    return {
      id: String(data?.sub || data?.id || "me"),
      username: String(data?.name || data?.email || "linkedin_user"),
    };
  }

  // Auto-reconnect previously linked state on startup
  async function autoReconnect() {
    if (!db || !config || config.NODE_ENV === "test") return;
    try {
      const [linked] = await rows<{ value: string }>(db,
        "SELECT value FROM settings WHERE name='linkedin_linked'");
      if (linked?.value !== "1") return;
      const creds = await resolveCredentials();
      if (!creds.token) return;
      const info = await verifyAccount(creds.token);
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
        const verified = await verifyAccount(rawToken);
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
        await setSetting("linkedin_linked", "1");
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
        const verified = await verifyAccount(creds.token);
        userId = verified.id;
        username = verified.username;
        status = "connected";
        await setSetting("linkedin_linked", "1");
        res.json({ ok: true, status, userId, username });
        return;
      }

      // If Client ID is available, generate OAuth / QR authorization link
      const clientId = cfg.clientId || config?.LINKEDIN_CLIENT_ID;
      const redirectUri = `${config?.APP_ORIGIN || "http://127.0.0.1:3000"}/api/linkedin-ext/callback`;
      if (clientId) {
        status = "initializing";
        error = "";
        const verifier = base64url(randomBytes(32));
        const challenge = base64url(createHash("sha256").update(verifier).digest());
        const state = base64url(randomBytes(16));
        pendingVerifier = verifier;
        pendingState = state;

        const authBase = cfg.authUrl || "https://www.linkedin.com/oauth/v2/authorization";
        const url = `${authBase}?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}&scope=openid%20profile%20email%20w_member_social`;

        authLink = url;
        qrCodeData = await qrcode.toDataURL(url, { margin: 1, width: 280 });
        status = "qr_ready";
        res.json({ ok: true, status, link: authLink, qr: qrCodeData });
        return;
      }

      res.status(400).json({ error: "LinkedIn access token or Client ID is required to connect." });
    } catch (err) {
      status = "disconnected";
      error = err instanceof Error ? err.message : "LinkedIn connection failed";
      res.status(400).json({ error });
    }
  });

  router.get("/callback", async (req, res) => {
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    if (!code || !pendingState || state !== pendingState) {
      res.status(400).send("Invalid or expired OAuth state for LinkedIn.");
      return;
    }
    pendingState = ""; // one use only
    try {
      const cfg = await readExtConfig();
      const redirectUri = `${config?.APP_ORIGIN || "http://127.0.0.1:3000"}/api/linkedin-ext/callback`;
      const tokenUrl = cfg.tokenUrl || "https://www.linkedin.com/oauth/v2/accessToken";

      const tokenRes = await fetch(tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: cfg.clientId || "",
          client_secret: cfg.clientSecret || "",
          code,
          redirect_uri: redirectUri,
        }),
      });
      const data = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !data.access_token) {
        throw new Error(data?.error_description || data?.error || "Failed to exchange authorization code for LinkedIn");
      }

      const verified = await verifyAccount(data.access_token);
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
      await setSetting("linkedin_linked", "1");
      userId = verified.id;
      username = verified.username;
      status = "connected";
      qrCodeData = "";
      authLink = "";
      res.send("<html><body><h2>✅ LinkedIn connected successfully!</h2><p>You can close this tab and return to AI Office.</p><script>window.opener?.postMessage('linkedin_linked','*');setTimeout(()=>window.close(),2500);</script></body></html>");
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
    await setSetting("linkedin_linked", "0");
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
    const creds = await resolveCredentials();
    if (!creds.token) {
      res.status(400).json({ error: "LinkedIn is not connected yet." });
      return;
    }
    const authorUrn = `urn:li:person:${creds.userId || userId || "me"}`;
    try {
      const postRes = await fetch("https://api.linkedin.com/v2/ugcPosts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${creds.token}`,
          "X-Restli-Protocol-Version": "2.0.0",
        },
        body: JSON.stringify({
          author: authorUrn.includes("urn:li:") ? authorUrn : `urn:li:person:${authorUrn}`,
          lifecycleState: "PUBLISHED",
          specificContent: {
            "com.linkedin.ugc.ShareContent": {
              shareCommentary: { text: message },
              shareMediaCategory: "NONE",
            },
          },
          visibility: {
            "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC",
          },
        }),
      });
      const postData = await postRes.json().catch(() => ({}));
      if (!postRes.ok) {
        throw new Error(postData?.message || "Failed to publish LinkedIn post");
      }
      res.json({ ok: true, postId: postData.id || "published" });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to publish LinkedIn post" });
    }
  });

  return router;
}
