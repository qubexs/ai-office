import { z } from "zod";
import { hashPassword } from "./auth.js";
import { loadConfig } from "./config.js";
import { connect, exec, migrate, rows } from "./db.js";

const [command, email, role, department, floor = "*"] = process.argv.slice(2);
const db = connect(loadConfig().DATABASE_URL);
try {
  if (command === "migrate") {
    await migrate(db);
    console.log("database ready");
  } else if (command === "user") {
    const password = process.env.NEW_PASSWORD ?? "";
    if (password.length < 8) throw new Error("set NEW_PASSWORD with at least 8 characters");
    const user = z.object({ email: z.email(), role: z.enum(["admin", "approver", "staff"]),
      department: z.string().min(1), floor: z.string().default("*") }).parse({ email, role, department, floor });
    await migrate(db);
    const known = async (sql: string, value: string) => value === "*" || (await rows(db, sql, [value])).length > 0;
    if (!(await known("SELECT 1 FROM departments WHERE key=?", user.department))) throw new Error(`no department "${user.department}"`);
    if (!(await known("SELECT 1 FROM levels WHERE code=?", user.floor))) throw new Error(`no level "${user.floor}"`);
    await exec(db, `INSERT INTO users(email,password_hash,role,department,floor) VALUES(?,?,?,?,?)
      ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash, role=excluded.role, department=excluded.department, floor=excluded.floor, active=1`,
      [user.email, await hashPassword(password), user.role, user.department, user.floor]);
    await exec(db, "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email=?)", [user.email]);
    console.log("user saved");
  } else throw new Error("commands: migrate | user <email> <role> <department> [floor]");
} finally {
  await db.end();
}
