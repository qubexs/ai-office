import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { Response } from "express";
import { promisify } from "node:util";
import { exec, rows, type Db } from "./db.js";
import type { Actor } from "./engine.js";

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

export const SESSION_COOKIE = "office_session";
/** The browser cookie used by password, QR and SSO sign-in. */
export const setSessionCookie = (res: Response, token: string, secure: boolean) =>
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: "strict", secure, maxAge: 8 * 3600_000, path: "/" });

/** Creates an 8-hour session for any sign-in method and returns the browser token. */
export async function createSession(db: Db, userId: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await exec(db, "INSERT INTO sessions VALUES(?,?,datetime('now', '+8 hours'))", [sha(token), userId]);
  return token;
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 64)).toString("hex")}`;
}

async function verify(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const expected = Buffer.from(hash ?? "", "hex");
  const actual = await derive(password, Buffer.from(salt ?? "", "hex"), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const DUMMY = `${"00".repeat(16)}:${"00".repeat(64)}`;

export async function login(db: Db, email: string, password: string): Promise<string | null> {
  const [user] = await rows<{ id: number; password_hash: string }>(db, "SELECT id,password_hash FROM users WHERE email=? AND active", [email]);
  // Hash even for unknown emails so timing does not reveal who has an account.
  if (!(await verify(password, user?.password_hash ?? DUMMY)) || !user) return null;
  return createSession(db, user.id);
}

export async function session(db: Db, token: string): Promise<Actor | null> {
  const [user] = await rows<Actor>(db, `SELECT u.id,u.email,u.role,u.department,u.floor FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at > datetime('now') AND u.active`, [sha(token)]);
  return user ?? null;
}

export const logout = (db: Db, token: string) => exec(db, "DELETE FROM sessions WHERE token_hash=?", [sha(token)]);
