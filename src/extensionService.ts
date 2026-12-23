import express, { type NextFunction, type Request, type Response } from "express";
import { loadConfig } from "./config.js";
import { connect, migrate, rows } from "./db.js";
import { Problem } from "./engine.js";
import { createWhatsAppExtensionRouter } from "./whatsappExtension.js";
import { createTelegramExtensionRouter } from "./telegramExtension.js";
import { createDiscordExtensionRouter } from "./discordExtension.js";
import { createThreadsExtensionRouter } from "./threadsExtension.js";
import { createXExtensionRouter } from "./xExtension.js";
import { createLinkedInExtensionRouter } from "./linkedinExtension.js";
import { WEB_PROVIDERS, createWebQrManager } from "./webQrSessions.js";
import { timingSafeEqual } from "node:crypto";
import { createWebExtensionRouter } from "./webExtension.js";

/**
 * Dedicated background Node service for social / messaging extensions.
 *
 * It owns:
 *  - WhatsApp Web linked-device session (whatsapp-web.js)
 *  - Telegram / Discord bot API fallback sessions
 *  - Threads / X / LinkedIn OAuth API fallback sessions
 *  - Generic web-app QR login sessions (headless Chromium, persistent profile)
 *
 * The main web server proxies /api/*-ext and /api/web-ext here, so extension
 * sessions keep running independently of HTTP requests and frontend reloads.
 */
process.on("unhandledRejection", (reason) => {
  console.error("[ext-service] unhandled promise rejection:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("[ext-service] uncaught exception:", error);
});

const config = loadConfig();
const db = await connect(config.DATABASE_URL);
await migrate(db);
if (!config.EXTENSION_SERVICE_SECRET) {
  const [stored] = await rows<{ value: string }>(db, "SELECT value FROM settings WHERE name='extension_service_secret'");
  if (stored?.value) (config as typeof config & { EXTENSION_SERVICE_SECRET: string }).EXTENSION_SERVICE_SECRET = stored.value;
}
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));

const serviceSecret = config.EXTENSION_SERVICE_SECRET;
const validSecret = (value: unknown) => {
  if (!serviceSecret || typeof value !== "string") return false;
  const a = Buffer.from(value);
  const b = Buffer.from(serviceSecret);
  return a.length === b.length && timingSafeEqual(a, b);
};
app.use((req, res, next) => {
  const supplied = req.headers["x-extension-service-secret"];
  const value = Array.isArray(supplied) ? supplied[0] : supplied;
  if (!validSecret(value)) return res.status(401).json({ error: "extension service authentication required" });
  const host = req.headers.host?.split(":")[0];
  if (host !== "127.0.0.1" && host !== "localhost") return res.status(403).json({ error: "unexpected host" });
  next();
});

const webManager = createWebQrManager(db, config);

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "extension-service", pid: process.pid, providers: WEB_PROVIDERS.length });
});

app.use("/whatsapp-ext", createWhatsAppExtensionRouter(db, config));
app.use("/telegram-ext", createTelegramExtensionRouter(db, config));
app.use("/discord-ext", createDiscordExtensionRouter(db, config));
app.use("/threads-ext", createThreadsExtensionRouter(db, config));
app.use("/x-ext", createXExtensionRouter(db, config));
app.use("/linkedin-ext", createLinkedInExtensionRouter(db, config));
app.use("/web-ext", createWebExtensionRouter(db, config, webManager));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof Problem) return void res.status(error.status).json({ error: error.message });
  console.error("[ext-service] error:", error);
  res.status(500).json({ error: error instanceof Error ? error.message : "extension service error" });
});

const port = config.EXTENSION_SERVICE_PORT;
const host = "127.0.0.1";
const server = app.listen(port, host, () => {
  console.log(`[ext-service] listening on http://${host}:${port}`);
  // Restore saved web-app QR sessions after startup.
  void webManager.autoReconnect();
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.log(`[ext-service] port ${port} already in use; another extension service is running.`);
    process.exit(0);
  }
  console.error("[ext-service] server error:", error);
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`[ext-service] ${signal} received, shutting down…`);
    server.close(() => {
      void webManager.shutdown().finally(() => {
        void db.end().finally(() => process.exit(0));
      });
    });
    setTimeout(() => process.exit(0), 8000).unref?.();
  });
}
