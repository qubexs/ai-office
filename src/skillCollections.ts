/**
 * Skill collections: reusable bundles of agent skills. Built-in collections are
 * seeded by the migration; admins can save their own collections in Settings or
 * from the Hire agent dialog and reuse them for agents later.
 */
import express, { type Response } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import { audit, exec, json, rows, type Db } from "./db.js";
import { Problem, type Actor } from "./engine.js";
import { KINDS, type Kind } from "./office.js";

interface CollectionRow {
  id: number; key: string; label: string; description: string; skills: string;
  builtin: number; created_at: string; updated_at: string;
}

const skill = z.enum(KINDS as [Kind, ...Kind[]]);
const collectionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  skills: z.array(skill).min(1).max(KINDS.length),
});
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);

const show = (row: CollectionRow) => ({
  id: row.id, key: row.key, label: row.label, description: row.description,
  skills: json<Kind[]>(row.skills), builtin: Boolean(row.builtin),
  createdAt: row.created_at, updatedAt: row.updated_at,
});

export function skillCollectionRoutes(db: Db, _config: Config) {
  const router = express.Router();
  const me = (res: Response) => res.locals.user as Actor;
  const admin = (res: Response) => {
    if (me(res).role !== "admin") throw new Problem("admins only", 403);
    return me(res);
  };

  router.get("/skill-collections", async (_req, res) => {
    admin(res);
    const list = await rows<CollectionRow>(db, "SELECT * FROM skill_collections ORDER BY builtin DESC, label, key");
    res.json(list.map(show));
  });

  router.post("/skill-collections", async (req, res) => {
    const user = admin(res);
    const body = collectionSchema.parse(req.body);
    const base = slug(body.label) || "collection";
    let key = base;
    for (let n = 2; (await rows(db, "SELECT 1 FROM skill_collections WHERE key=?", [key])).length; n++) key = `${base}-${n}`;
    const { insertId } = await exec(db,
      "INSERT INTO skill_collections(key,label,description,skills) VALUES(?,?,?,?)",
      [key, body.label, body.description, JSON.stringify([...new Set(body.skills)])]);
    await audit(db, null, user.email, "skill_collection_added", { key, label: body.label, skills: body.skills });
    res.status(201).json({ id: insertId, key });
  });

  router.post("/skill-collections/:id", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const body = collectionSchema.parse(req.body);
    const [old] = await rows<CollectionRow>(db, "SELECT * FROM skill_collections WHERE id=?", [id]);
    if (!old) throw new Problem("skill collection not found", 404);
    if (old.builtin) throw new Problem("built-in skill collections cannot be changed", 409);
    await exec(db,
      "UPDATE skill_collections SET label=?, description=?, skills=?, updated_at=datetime('now') WHERE id=?",
      [body.label, body.description, JSON.stringify([...new Set(body.skills)]), id]);
    await audit(db, null, user.email, "skill_collection_changed", { id, key: old.key, label: body.label, skills: body.skills });
    res.json({ ok: true });
  });

  router.post("/skill-collections/:id/delete", async (req, res) => {
    const user = admin(res);
    const id = z.coerce.number().int().positive().parse(req.params.id);
    const [old] = await rows<CollectionRow>(db, "SELECT * FROM skill_collections WHERE id=?", [id]);
    if (!old) throw new Problem("skill collection not found", 404);
    if (old.builtin) throw new Problem("built-in skill collections cannot be deleted", 409);
    await exec(db, "DELETE FROM skill_collections WHERE id=?", [id]);
    await audit(db, null, user.email, "skill_collection_deleted", { id, key: old.key });
    res.json({ ok: true });
  });

  return router;
}
