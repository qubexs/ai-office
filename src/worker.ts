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
// Beat on a timer so a long model call does not make this worker look dead and let another one redo its case.
const beat = setInterval(() => { heartbeat(db, worker).catch((error) => console.error(error)); }, 5000);
try {
  while (running) {
    try {
      const worked = await workOnce(db, config, tools, { worker });
      if (!worked) await sleep(2000);
    } catch (error) {
      console.error(error);
      await sleep(5000);
    }
  }
} finally {
  clearInterval(beat);
  await markWorkerOffline(db, worker.id).catch(() => {});
  await db.end();
}
