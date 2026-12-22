import { type Response, Router } from "express";
import type { Config } from "./config.js";
import { type Db } from "./db.js";
import { extensionActive } from "./extensions.js";
import { createWebQrManager, getWebProvider } from "./webQrSessions.js";

/**
 * Generic web-app QR login routes for social / messaging extensions.
 * Mounted by the dedicated background extension service and exposed to the
 * frontend through the main server proxy at /api/web-ext.
 */
export function createWebExtensionRouter(db?: Db, config?: Config, manager = createWebQrManager(db, config)) {
  const router = Router();

  async function guard(key: string, res: Response) {
    if (!getWebProvider(key)) {
      res.status(404).json({ error: "unknown extension" });
      return false;
    }
    if (db && !(await extensionActive(db, key))) {
      res.status(403).json({ error: "extension is inactive. Enable it in Settings → Integrations." });
      return false;
    }
    return true;
  }

  router.get("/providers", (_req, res) => {
    res.json({ service: "extension-service", providers: manager.listProviders() });
  });

  router.get("/:key/status", async (req, res) => {
    const key = String(req.params.key ?? "").toLowerCase();
    const provider = getWebProvider(key);
    if (!provider) return void res.status(404).json({ error: "unknown extension" });
    const enabled = db ? await extensionActive(db, key).catch(() => true) : true;
    res.json({ ...manager.status(key), extensionActive: enabled });
  });

  router.post("/:key/connect", async (req, res) => {
    const key = String(req.params.key ?? "").toLowerCase();
    if (!(await guard(key, res))) return;
    const provider = getWebProvider(key)!;
    if (!provider.webSupported || provider.dedicated) {
      return void res.json({
        ok: false,
        fallback: true,
        ...manager.status(key),
        reason: provider.dedicated
          ? `${provider.label} uses its dedicated QR session route.`
          : `Web-app QR login is not available for ${provider.label}. Use the API / webhook fallback.`,
      });
    }
    const status = await manager.connect(key);
    if (status.status === "disconnected" && status.error) {
      return void res.status(400).json({ ok: false, ...status });
    }
    res.json({ ok: true, ...status });
  });

  router.post("/:key/restart", async (req, res) => {
    const key = String(req.params.key ?? "").toLowerCase();
    if (!(await guard(key, res))) return;
    const provider = getWebProvider(key)!;
    if (!provider.webSupported || provider.dedicated) {
      return void res.json({
        ok: false,
        fallback: true,
        ...manager.status(key),
        reason: `Web-app QR login is not available for ${provider.label}.`,
      });
    }
    const status = await manager.restart(key);
    res.json({ ok: true, ...status });
  });

  router.post("/:key/disconnect", async (req, res) => {
    const key = String(req.params.key ?? "").toLowerCase();
    if (!(await guard(key, res))) return;
    const status = await manager.disconnect(key);
    res.json({ ok: true, ...status });
  });

  // Compatibility helper for status of all providers at once.
  router.get("/status", (_req, res) => {
    res.json({ service: "extension-service", providers: manager.listProviders() });
  });

  return router;
}
