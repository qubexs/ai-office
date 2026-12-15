import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig } from "./config.js";
import { connector } from "./connectors.js";
import { connect } from "./db.js";
import { recover, workOnce } from "./engine.js";

const config = loadConfig();
const db = connect(config.DATABASE_URL);
const tools = connector(config);
let running = true;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { running = false; });

console.log("worker started");
while (running) {
  try {
    await recover(db);
    if (!(await workOnce(db, config, tools))) await sleep(2000);
  } catch (error) {
    console.error(error);
    await sleep(5000);
  }
}
await db.end();
