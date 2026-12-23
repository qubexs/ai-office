// Creates .env from .env.example with a machine-correct absolute SQLite path.
// Run from anywhere: `node scripts/init-env.mjs`. Existing .env is never overwritten.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = resolve(root, ".env");
const examplePath = resolve(root, ".env.example");

if (existsSync(envPath)) {
  console.log("[AI Office] .env already exists - keeping it.");
  process.exit(0);
}
if (!existsSync(examplePath)) {
  console.error("[AI Office] .env.example not found - cannot create .env.");
  process.exit(1);
}

// db.connect() strips "sqlite://", so the value is "sqlite://" + absolute path.
// On Windows this gives sqlite://D:/...; on Linux/macOS sqlite:///home/...
const databaseUrl = "sqlite://" + resolve(root, "ai_office.db").replace(/\\/g, "/");
const text = readFileSync(examplePath, "utf8")
  .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${databaseUrl}`)
  .replace(/^OFFICE_SECRET_KEY=.*$/m, `OFFICE_SECRET_KEY=${randomBytes(32).toString("base64url")}`);
writeFileSync(envPath, text);
console.log(`[AI Office] Created .env with DATABASE_URL=${databaseUrl}`);
