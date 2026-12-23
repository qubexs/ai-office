/**
 * Sign-in options: QR device pairing, Google, Microsoft and any OpenID Connect provider.
 * Password sign-in stays in app.ts.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import express, { type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { toString as qrToString } from "qrcode";
import { z } from "zod";
import { createSession, hashPassword, session, setSessionCookie, SESSION_COOKIE } from "./auth.js";
import type { Config } from "./config.js";
import { audit, exec, rows, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";

const sha = (value: string) => createHash("sha256").update(value).digest();
const sameSecret = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const cleanOrigin = (config: Config) => config.APP_ORIGIN.replace(/\/+$/, "");
const cookieToken = (req: Request) =>
  req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1) ?? "";
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const emailPattern = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

interface Tokens { access_token?: string; id_token?: string }
interface Profile { email?: string; name?: string }
interface Provider {
  id: string; label: string; kind: "oauth" | "oidc";
  authorize(state: string, challenge: string, redirect: string): Promise<string>;
  exchange(code: string, verifier: string, redirect: string): Promise<Tokens>;
  profile(tokens: Tokens): Promise<Profile>;
}

async function postForm(url: string, form: Record<string, string>) {
  const res = await fetch(url, {
    method: "POST", body: new URLSearchParams(form),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    redirect: "error", signal: AbortSignal.timeout(15_000),
  });
  const body = await res.text();
  let data: Record<string, unknown> = {};
  try { data = body ? JSON.parse(body) : {}; } catch { /* not JSON */ }
  if (!res.ok) throw new Error(text(data.error_description) ?? text(data.error) ?? `provider returned ${res.status}`);
  return data;
}

async function bearer(url: string, token: string) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`provider returned ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/** The id_token comes straight from the token endpoint over TLS; read its claims for the email. */
function idClaims(token?: string): Record<string, unknown> {
  const payload = token?.split(".")[1];
  if (!payload) return {};
  try { return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>; }
  catch { return {}; }
}

function emailOf(...sources: Record<string, unknown>[]): string | undefined {
  for (const source of sources)
    for (const key of ["email", "preferred_username", "upn", "mail", "userPrincipalName"]) {
      const value = text(source[key])?.trim().toLowerCase();
      if (value && emailPattern.test(value)) return value;
    }
  return undefined;
}

function authorizeUrl(base: string, fields: Record<string, string>) {
  return `${base}?${new URLSearchParams(fields)}`;
}

const oidcCache = new Map<string, Promise<Record<string, unknown>>>();
async function discover(issuer: string) {
  const key = issuer.replace(/\/+$/, "");
  const cached = oidcCache.get(key);
  if (cached) return cached;
  const loading = (async () => {
    const res = await fetch(`${key}/.well-known/openid-configuration`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`OpenID discovery returned ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  })();
  oidcCache.set(key, loading);
  loading.catch(() => oidcCache.delete(key));
  return loading;
}

function google(config: Config): Provider {
  return {
    id: "google", label: "Google", kind: "oauth",
    authorize: async (state, challenge, redirect) => authorizeUrl("https://accounts.google.com/o/oauth2/v2/auth", {
      client_id: config.GOOGLE_CLIENT_ID!, redirect_uri: redirect, response_type: "code",
      scope: "openid email profile", state, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
    }),
    exchange: async (code, verifier, redirect) => postForm("https://oauth2.googleapis.com/token", {
      grant_type: "authorization_code", code, client_id: config.GOOGLE_CLIENT_ID!,
      client_secret: config.GOOGLE_CLIENT_SECRET!, redirect_uri: redirect, code_verifier: verifier,
    }),
    profile: async (tokens) => {
      const claims = idClaims(tokens.id_token);
      const info = tokens.access_token ? await bearer("https://openidconnect.googleapis.com/v1/userinfo", tokens.access_token) : {};
      if (info.email_verified === false) throw new Error("this Google email is not verified");
      return { email: emailOf(info, claims), name: text(info.name) ?? text(claims.name) };
    },
  };
}

function microsoft(config: Config): Provider {
  const tenant = config.MS_TENANT_ID;
  if (!tenant) throw new Error("MS_TENANT_ID is required for Microsoft sign-in");
  const base = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
  return {
    id: "microsoft", label: "Microsoft", kind: "oauth",
    authorize: async (state, challenge, redirect) => authorizeUrl(`${base}/authorize`, {
      client_id: config.MS_CLIENT_ID!, redirect_uri: redirect, response_type: "code",
      response_mode: "query", scope: "openid email profile User.Read", state,
      code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
    }),
    exchange: async (code, verifier, redirect) => postForm(`${base}/token`, {
      grant_type: "authorization_code", code, client_id: config.MS_CLIENT_ID!,
      client_secret: config.MS_CLIENT_SECRET!, redirect_uri: redirect, code_verifier: verifier,
      scope: "openid email profile User.Read",
    }),
    profile: async (tokens) => {
      const claims = idClaims(tokens.id_token);
      let info: Record<string, unknown> = {};
      if (tokens.access_token) {
        try { info = await bearer("https://graph.microsoft.com/oidc/userinfo", tokens.access_token); } catch { /* id_token is enough */ }
      }
      const tokenTenant = text(claims.tid) ?? text(info.tid);
      if (!tokenTenant || tokenTenant.toLowerCase() !== tenant.toLowerCase())
        throw new Error("Microsoft account belongs to an unexpected tenant");
      return { email: emailOf(info, claims), name: text(info.name) ?? text(claims.name) };
    },
  };
}

function genericOidc(config: Config): Provider {
  return {
    id: "oidc", label: config.OIDC_LABEL || "Single sign-on", kind: "oidc",
    authorize: async (state, challenge, redirect) => {
      const doc = await discover(config.OIDC_ISSUER!);
      return authorizeUrl(String(doc.authorization_endpoint), {
        client_id: config.OIDC_CLIENT_ID!, redirect_uri: redirect, response_type: "code",
        scope: "openid email profile", state, code_challenge: challenge, code_challenge_method: "S256",
      });
    },
    exchange: async (code, verifier, redirect) => {
      const doc = await discover(config.OIDC_ISSUER!);
      return postForm(String(doc.token_endpoint), {
        grant_type: "authorization_code", code, client_id: config.OIDC_CLIENT_ID!,
        client_secret: config.OIDC_CLIENT_SECRET!, redirect_uri: redirect, code_verifier: verifier,
      });
    },
    profile: async (tokens) => {
      const doc = await discover(config.OIDC_ISSUER!);
      const claims = idClaims(tokens.id_token);
      let info: Record<string, unknown> = {};
      if (tokens.access_token && doc.userinfo_endpoint)
        try { info = await bearer(String(doc.userinfo_endpoint), tokens.access_token); } catch { /* id_token is enough */ }
      const verified = info.email_verified ?? claims.email_verified;
      if (verified !== true) throw new Error("OIDC email is not verified");
      return { email: emailOf(info, claims), name: text(info.name) ?? text(claims.name) };
    },
  };
}

/** Only providers with complete credentials are offered on the sign-in page. */
export function oauthProviders(config: Config): Provider[] {
  const list: Provider[] = [];
  if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) list.push(google(config));
  if (config.MS_CLIENT_ID && config.MS_CLIENT_SECRET) {
    if (config.MS_TENANT_ID) list.push(microsoft(config));
    else console.warn("Microsoft sign-in disabled: set MS_TENANT_ID to enable it.");
  }
  if (config.OIDC_ISSUER && config.OIDC_CLIENT_ID && config.OIDC_CLIENT_SECRET) list.push(genericOidc(config));
  return list;
}

const callback = (config: Config, provider: string) => `${cleanOrigin(config)}/api/auth/oauth/${provider}/callback`;
const failure = (config: Config, message: string) =>
  `${cleanOrigin(config)}/?authError=${encodeURIComponent(message)}`;

export function authRoutes(db: Db, config: Config) {
  const router = express.Router();
  const secure = config.APP_ORIGIN.startsWith("https:");
  const startLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const pollLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 400, standardHeaders: true, legacyHeaders: false });
  const qrMinutes = 2;

  router.get("/providers", (_req, res) => {
    res.json({
      password: true, qr: true,
      oauth: oauthProviders(config).map(({ id, label, kind }) => ({ id, label, kind })),
      ssoAutoCreate: config.SSO_AUTO_CREATE === "yes",
    });
  });

  // ---- OAuth / OIDC ----
  router.get("/oauth/:provider/start", startLimiter, async (req, res, next) => {
    const provider = oauthProviders(config).find((p) => p.id === req.params.provider);
    if (!provider) return next();
    try {
      const state = randomBytes(24).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      const challenge = sha(verifier).toString("base64url");
      await exec(db, "DELETE FROM auth_states WHERE expires_at < datetime('now')");
      await exec(db, "INSERT INTO auth_states(state,provider,verifier,expires_at) VALUES(?,?,?,datetime('now','+10 minutes'))",
        [state, provider.id, verifier]);
      res.redirect(await provider.authorize(state, challenge, callback(config, provider.id)));
    } catch (error) {
      res.redirect(failure(config, error instanceof Error ? error.message : "sign-in could not start"));
    }
  });

  router.get("/oauth/:provider/callback", async (req, res, next) => {
    const provider = oauthProviders(config).find((p) => p.id === req.params.provider);
    if (!provider) return next();
    try {
      const query = z.object({
        code: z.string().max(4000).optional(), state: z.string().max(200).optional(),
        error: z.string().max(200).optional(), error_description: z.string().max(500).optional(),
      }).parse(req.query);
      if (query.error) return void res.redirect(failure(config, query.error_description || query.error));
      if (!query.code || !query.state) return void res.redirect(failure(config, "sign-in was cancelled"));
      const [row] = await rows<{ provider: string; verifier: string | null }>(db,
        "SELECT provider,verifier FROM auth_states WHERE state=? AND expires_at > datetime('now')", [query.state]);
      await exec(db, "DELETE FROM auth_states WHERE state=?", [query.state]);
      if (!row || row.provider !== provider.id) return void res.redirect(failure(config, "sign-in link expired, try again"));

      const tokens = await provider.exchange(query.code, row.verifier ?? "", callback(config, provider.id));
      const profile = await provider.profile(tokens);
      const email = profile.email?.toLowerCase();
      if (!email) return void res.redirect(failure(config, "the provider did not return an email address"));
      const domains = config.OAUTH_ALLOWED_DOMAINS.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
      if (domains.length && !domains.some((d) => email.endsWith(`@${d}`)))
        return void res.redirect(failure(config, "this email domain is not allowed"));

      let [user] = await rows<{ id: number; email: string; active: number }>(db,
        "SELECT id,email,active FROM users WHERE lower(email)=?", [email]);
      if (!user && config.SSO_AUTO_CREATE === "yes") {
        const hash = await hashPassword(randomBytes(32).toString("hex"));
        await exec(db, "INSERT INTO users(email,password_hash,role,department,floor,active) VALUES(?,?,'staff',?,?,1)",
          [email, hash, config.SSO_DEFAULT_DEPARTMENT, config.SSO_DEFAULT_FLOOR]);
        await audit(db, null, email, "sso_user_created", { provider: provider.id, department: config.SSO_DEFAULT_DEPARTMENT });
        [user] = await rows<{ id: number; email: string; active: number }>(db,
          "SELECT id,email,active FROM users WHERE lower(email)=?", [email]);
      }
      if (!user?.active) return void res.redirect(failure(config, `no active office account for ${email}; ask an admin to create one`));
      const token = await createSession(db, user.id);
      setSessionCookie(res, token, secure);
      await audit(db, null, email, "signed_in", { method: provider.id });
      res.redirect(`${cleanOrigin(config)}/`);
    } catch (error) {
      res.redirect(failure(config, error instanceof Error ? error.message : "sign-in failed"));
    }
  });

  // ---- QR sign-in: a signed-in phone approves the browser that shows the code ----
  router.post("/qr/start", startLimiter, async (_req, res) => {
    const id = randomBytes(12).toString("base64url");
    const secret = randomBytes(32).toString("base64url");
    const ticket = `${id}.${secret}`;
    await exec(db, "DELETE FROM qr_logins WHERE expires_at < datetime('now','-1 day')");
    await exec(db, "INSERT INTO qr_logins(id,secret_hash,expires_at) VALUES(?,?,datetime('now',?))",
      [id, sha(secret).toString("hex"), `+${qrMinutes} minutes`]);
    const url = `${cleanOrigin(config)}/?qr=${encodeURIComponent(ticket)}`;
    const svg = await qrToString(url, { type: "svg", margin: 1, width: 232, errorCorrectionLevel: "M" });
    res.json({ ticket, url, svg, expiresIn: qrMinutes * 60 });
  });

  router.post("/qr/poll", pollLimiter, async (req, res) => {
    const { ticket } = z.object({ ticket: z.string().min(10).max(300) }).parse(req.body);
    const [id, secret] = ticket.split(".");
    if (!id || !secret) return void res.json({ status: "expired" });
    const [row] = await rows<{
      status: string; secret_hash: string; user_id: number | null; expires_at: string; expired: number;
    }>(db, `SELECT status,secret_hash,user_id,expires_at,
        CASE WHEN expires_at <= datetime('now') THEN 1 ELSE 0 END expired FROM qr_logins WHERE id=?`, [id]);
    if (!row || row.status === "consumed" || row.expired)
      return void res.json({ status: "expired" });
    if (!sameSecret(sha(secret), Buffer.from(row.secret_hash, "hex"))) return void res.json({ status: "expired" });
    if (row.status !== "approved" || !row.user_id) return void res.json({ status: "pending" });

    const [user] = await rows<{ id: number; email: string }>(db, "SELECT id,email FROM users WHERE id=? AND active", [row.user_id]);
    if (!user) return void res.json({ status: "expired" });
    const token = await createSession(db, user.id);
    await exec(db, "UPDATE qr_logins SET status='consumed', consumed_at=datetime('now') WHERE id=? AND status='approved'", [id]);
    setSessionCookie(res, token, secure);
    await audit(db, null, user.email, "signed_in", { method: "qr" });
    res.json({ status: "approved", email: user.email });
  });

  router.post("/qr/approve", async (req, res) => {
    const user = await session(db, cookieToken(req));
    if (!user) throw new Problem("sign in on this device first", 401);
    const { ticket } = z.object({ ticket: z.string().min(10).max(300) }).parse(req.body);
    const [id, secret] = ticket.split(".");
    if (!id || !secret) throw new Problem("this QR code is not valid", 404);
    const [row] = await rows<{ status: string; secret_hash: string; expires_at: string; expired: number }>(db,
      `SELECT status,secret_hash,expires_at,CASE WHEN expires_at <= datetime('now') THEN 1 ELSE 0 END expired
       FROM qr_logins WHERE id=?`, [id]);
    if (!row || row.status !== "pending" || row.expired) throw new Problem("this QR code expired, show a new one", 409);
    if (!sameSecret(sha(secret), Buffer.from(row.secret_hash, "hex"))) throw new Problem("this QR code is not valid", 404);
    await exec(db, "UPDATE qr_logins SET status='approved', user_id=?, approved_at=datetime('now') WHERE id=? AND status='pending'",
      [(user as Actor).id, id]);
    await audit(db, null, (user as Actor).email, "qr_approved", { loginId: id });
    res.json({ ok: true, email: (user as Actor).email });
  });

  return router;
}
