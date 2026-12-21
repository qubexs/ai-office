import { setTimeout as sleep } from "node:timers/promises";
import { loadConfig } from "./config.js";
import { connector } from "./connectors.js";
import { connect } from "./db.js";
import { recover, workOnce } from "./engine.js";
import { heartbeat, markWorkerOffline, registerWorker, workerScope } from "./runtime.js";

const config = loadConfig();
const db = connect(config.DATABASE_URL);
const tools = connector(config, db);
const worker = workerScope(config);
let running = true;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { running = false; });

await registerWorker(db, worker);
await recover(db);
console.log(`worker started: ${worker.id} departments=${worker.departments.join(",")} floors=${worker.floors.join(",")}`);
let lastBeat = 0;
try {
  while (running) {
    try {
      if (Date.now() - lastBeat > 3000) {
        await heartbeat(db, worker);
        lastBeat = Date.now();
      }
      const worked = await workOnce(db, config, tools, { worker });
      if (!worked) {
        await heartbeat(db, worker);
        lastBeat = Date.now();
        await sleep(2000);
      }
    } catch (error) {
      console.error(error);
      await sleep(5000);
    }
  }
} finally {
  await markWorkerOffline(db, worker.id).catch(() => {});
  await db.end();
}
