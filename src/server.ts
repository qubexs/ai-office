import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { connect, migrate } from "./db.js";
import { ensureExtensionService } from "./extensionServiceClient.js";

// Third-party libraries (whatsapp-web.js/puppeteer in particular) can reject
// promises from internal event handlers. Log them instead of killing the web
// server - a WhatsApp session problem must never take down the office app.
process.on("unhandledRejection", (reason) => {
  console.error("[server] unhandled promise rejection:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("[server] uncaught exception:", error);
});

const config = loadConfig();
if (!config.OFFICE_SECRET_KEY)
  console.warn("OFFICE_SECRET_KEY is not set: API keys and tokens are saved unencrypted.");
const db = connect(config.DATABASE_URL);
await migrate(db);
const server = createApp(db, config).listen(config.PORT, config.HOST, () => {
  console.log(`AI Office on http://${config.HOST}:${config.PORT}`);
  if (config.NODE_ENV !== "test") {
    void ensureExtensionService(config, db).then((up) => {
      if (up) console.log("Extension background service is running.");
      else console.warn("Extension background service is not running; extension routes will retry on demand.");
    });
  }
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => server.close(() => void db.end()));
