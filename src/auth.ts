import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { exec, rows, type Db } from "./db.js";
import type { Actor } from "./engine.js";

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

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
  const token = randomBytes(32).toString("base64url");
  await exec(db, "INSERT INTO sessions VALUES(?,?,datetime('now', '+8 hours'))", [sha(token), user.id]);
  return token;
}

export async function session(db: Db, token: string): Promise<Actor | null> {
  const [user] = await rows<Actor>(db, `SELECT u.id,u.email,u.role,u.department,u.floor FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at > datetime('now') AND u.active`, [sha(token)]);
  return user ?? null;
}

export const logout = (db: Db, token: string) => exec(db, "DELETE FROM sessions WHERE token_hash=?", [sha(token)]);
