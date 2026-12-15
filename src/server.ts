import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { connect } from "./db.js";

const config = loadConfig();
const db = connect(config.DATABASE_URL);
const server = createApp(db, config).listen(config.PORT, config.HOST, () =>
  console.log(`AI Office on http://${config.HOST}:${config.PORT}`));
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => server.close(() => void db.end()));
