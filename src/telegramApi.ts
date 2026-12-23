import { Router, type Response } from "express";
import type { Config } from "./config.js";
import { rows, type Db } from "./db.js";
import { extensionActive } from "./extensions.js";
import type { Actor } from "./engine.js";

/**
 * Endpoint for Telegram incoming messages and action history.
 */
export function createTelegramExtensionApiRouter(db?: Db, _config?: Config) {
  const router = Router();
  const me = (res: Response) => res.locals.user as Actor;

  router.get("/", async (_req, res) => {
    try {
      const active = db ? await extensionActive(db, "telegram") : true;
      const messages: any[] = [];
      const actions: any[] = [];
      if (db) {
        const user = me(res);
        const conditions = ["(a.kind='send_telegram' OR k.workflow='telegram_report')"];
        const args: unknown[] = [];
        if (user.role === "approver") {
          if (user.department !== "*") { conditions.push("k.department=?"); args.push(user.department); }
          if (user.floor !== "*") { conditions.push("k.floor=?"); args.push(user.floor); }
        } else if (user.role !== "admin") {
          conditions.push("k.created_by=?");
          args.push(user.id);
        }
        const foundActions = await rows<{ id: number; case_id: number; agent: string; kind: string; status: string; note: string | null; payload: string; updated_at: string }>(db,
          `SELECT a.id,a.case_id,a.agent,a.kind,a.status,a.note,a.payload,a.updated_at
           FROM actions a JOIN cases k ON k.id=a.case_id WHERE ${conditions.join(" AND ")}
           ORDER BY a.id DESC LIMIT 50`, args);
        for (const a of foundActions) {
          const payload = JSON.parse(a.payload || "{}");
          actions.push({
            id: a.id, caseId: a.case_id, agent: a.agent, kind: a.kind, status: a.status, note: a.note,
            to: payload.to ?? payload.chat_id ?? null, preview: (payload.body ?? payload.message ?? "").slice(0, 220), at: a.updated_at,
          });
        }
      }
      res.json({
        status: { extensionActive: active },
        summary: { total: messages.length, queued: 0, running: 0, done: actions.filter(a => a.status === "done").length, failed: actions.filter(a => a.status === "failed").length, waitingApproval: actions.filter(a => a.status === "pending").length, problems: actions.filter(a => ["failed", "blocked"].includes(a.status)).length, repliesSent: actions.filter(a => a.status === "done").length },
        messages,
        actions,
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "telegram api error" });
    }
  });

  return router;
}
