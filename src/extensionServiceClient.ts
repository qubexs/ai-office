import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, openSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { join } from "node:path";
import type { Request, Response } from "express";
import type { Config } from "./config.js";

/** Base URL of the dedicated background extension service. */
export function extensionServiceBaseUrl(config: Config): string {
  const raw = config.EXTENSION_SERVICE_URL?.trim();
  if (raw) return raw.replace(/\/+$/, "");
  return `http://127.0.0.1:${config.EXTENSION_SERVICE_PORT}`;
}

async function serviceHealthy(config: Config, timeoutMs = 1200): Promise<boolean> {
  try {
    const res = await fetch(`${extensionServiceBaseUrl(config)}/health`, {
      headers: config.EXTENSION_SERVICE_SECRET ? { "x-extension-service-secret": config.EXTENSION_SERVICE_SECRET } : {},
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const body = await res.json().catch(() => ({})) as { ok?: boolean; service?: string };
    return Boolean(body?.ok);
  } catch {
    return false;
  }
}

let ensurePromise: Promise<boolean> | null = null;

function ensureInternalSecret(config: Config): string {
  const current = config.EXTENSION_SERVICE_SECRET;
  if (current) return current;
  const generated = randomBytes(32).toString("base64url");
  (config as Config & { EXTENSION_SERVICE_SECRET: string }).EXTENSION_SERVICE_SECRET = generated;
  process.env.EXTENSION_SERVICE_SECRET = generated;
  return generated;
}

/** Make sure the background extension service is running, spawning it detached if needed. */
export async function ensureExtensionService(config: Config): Promise<boolean> {
  ensureInternalSecret(config);
  if (await serviceHealthy(config)) return true;
  if (config.NODE_ENV === "test" || config.EXTENSION_SERVICE_AUTOSTART !== "yes") return false;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    try {
      const distScript = join(process.cwd(), "dist", "extensionService.js");
      const runningFromTs = process.argv.some((arg) => arg.replace(/\\/g, "/").endsWith(".ts"));
      let command = process.execPath;
      let args: string[];
      if (!runningFromTs && existsSync(distScript)) {
        args = ["--env-file-if-exists=.env", distScript];
      } else {
        const tsxCli = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
        if (!existsSync(tsxCli)) return false;
        args = ["--env-file-if-exists=.env", tsxCli, join(process.cwd(), "src", "extensionService.ts")];
      }
      let logFd: number | null = null;
      try {
        logFd = openSync(join(process.cwd(), ".extension-service.log"), "a");
      } catch {
        logFd = null;
      }
      const child = spawn(command, args, {
        cwd: process.cwd(),
        env: { ...process.env, EXTENSION_SERVICE_AUTOSTART: "no" },
        detached: true,
        windowsHide: true,
        stdio: logFd === null ? "ignore" : ["ignore", logFd, logFd],
      });
      if (logFd !== null) closeSync(logFd);
      child.unref();
      for (let i = 0; i < 40; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (await serviceHealthy(config, 800)) return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      ensurePromise = null;
    }
  })();
  return ensurePromise;
}

/** Proxy /api/<extension> requests to the background extension service. */
export async function proxyToExtensionService(req: Request, res: Response, config: Config): Promise<void> {
  const up = await ensureExtensionService(config);
  if (!up) {
    res.status(503).json({
      error: "Extension background service is not running. Start it with `npm run extensions` or restart the server.",
    });
    return;
  }
  const base = extensionServiceBaseUrl(config);
  const target = new URL(base);
  const path = req.originalUrl.replace(/^\/api(?=\/)/, "");
  const isHttps = target.protocol === "https:";
  const body: Buffer = (req as Request & { rawBody?: Buffer }).rawBody
    ?? (req.method === "GET" || req.method === "HEAD" ? Buffer.alloc(0) : Buffer.alloc(0));
  const headers: Record<string, string | string[] | undefined> = { ...req.headers };
  if (config.EXTENSION_SERVICE_SECRET) headers["x-extension-service-secret"] = config.EXTENSION_SERVICE_SECRET;
  delete headers.host;
  delete headers.cookie;
  delete headers["content-length"];
  delete headers["transfer-encoding"];
  if (body.length > 0) {
    headers["content-length"] = String(body.length);
  }

  await new Promise<void>((resolve) => {
    const client = isHttps ? https : http;
    const request = client.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (isHttps ? 443 : 80),
      method: req.method,
      path,
      headers,
    }, (upstream) => {
      res.status(upstream.statusCode ?? 502);
      for (const [key, value] of Object.entries(upstream.headers)) {
        if (value === undefined) continue;
        if (key.toLowerCase() === "transfer-encoding") continue;
        res.setHeader(key, value as string | string[]);
      }
      upstream.pipe(res);
      upstream.on("end", () => resolve());
      upstream.on("error", () => resolve());
    });
    request.on("error", (error) => {
      if (!res.headersSent) res.status(502).json({ error: `Extension service error: ${error.message}` });
      else res.end();
      resolve();
    });
    request.setTimeout(60_000, () => {
      request.destroy(new Error("extension service request timed out"));
    });
    if (body.length > 0) request.write(body);
    request.end();
  });
}
