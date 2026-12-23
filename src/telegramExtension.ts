import { Router } from "express";
import { randomBytes } from "node:crypto";
import qrcode from "qrcode";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { seal } from "./secrets.js";

/**
 * Telegram extension QR pairing.
 * A QR code opens https://t.me/<bot>?start=<ticket> in Telegram. Once the
 * person presses Start, the bot poller links their chat ID to the Telegram
 * extension (defaultChatId) and marks the session connected.
 */
export function createTelegramExtensionRouter(db?: Db, config?: Config) {
  const router = Router();

  let status = "disconnected"; // disconnected | initializing | qr_ready | connected
  let qrCodeData = "";
  let qrLink = "";
  let botUsername = "";
  let ticket = "";
  let connectedChatId = "";
  let connectedName = "";
  let error = "";
  let polling = false;
  let pollBusy = false;
  let updateOffset = 0;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  interface TelegramExtensionRow {
    id: number;
    token: string;
    config: string;
    active: number;
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    polling = false;
    pollBusy = false;
  }

  async function getTelegramExt(): Promise<TelegramExtensionRow | undefined> {
    if (!db) return undefined;
    const [row] = await rows<TelegramExtensionRow>(db,
      "SELECT id,token,config,active FROM extensions WHERE key='telegram'");
    return row;
  }

  async function readExtConfig(): Promise<Record<string, unknown>> {
    const ext = await getTelegramExt();
    if (!ext) return {};
    try {
      const parsed: unknown = JSON.parse(ext.config || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }

  async function updateExtConfig(patch: Record<string, unknown>) {
    if (!db) return;
    const ext = await getTelegramExt();
    if (!ext) return;
    const next = { ...(await readExtConfig()), ...patch };
    await exec(db, "UPDATE extensions SET config=?, updated_at=datetime('now') WHERE id=?",
      [seal(JSON.stringify(next)), ext.id]);
  }

  async function saveTokenToExtension(token: string) {
    if (!db) return;
    const ext = await getTelegramExt();
    if (ext) {
      await exec(db, "UPDATE extensions SET token=?, active=1, updated_at=datetime('now') WHERE id=?",
        [seal(token), ext.id]);
    }
  }

  async function setSetting(name: string, value: string) {
    if (!db) return;
    await exec(db,
      "INSERT INTO settings(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      [name, value]);
  }

  async function resolveToken(): Promise<string> {
    if (config?.TELEGRAM_BOT_TOKEN) return config.TELEGRAM_BOT_TOKEN;
    const ext = await getTelegramExt();
    if (!ext) return "";
    if (ext.token) return ext.token;
    const cfg = await readExtConfig();
    return typeof cfg.botToken === "string" ? cfg.botToken.trim() : "";
  }

  async function telegramApi(token: string, method: string, body?: unknown): Promise<any> {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.description || `Telegram API returned ${res.status}`);
    }
    return data?.result;
  }

  async function pollOnce(token: string) {
    if (pollBusy || !polling || status !== "qr_ready") return;
    pollBusy = true;
    try {
      const updates = await telegramApi(token, "getUpdates", { offset: updateOffset, timeout: 0 });
      if (!Array.isArray(updates)) return;
      for (const update of updates) {
        const updateId = Number(update?.update_id);
        if (Number.isFinite(updateId)) updateOffset = Math.max(updateOffset, updateId + 1);
        const message = update?.message ?? update?.edited_message;
        const text = String(message?.text ?? "").trim();
        if (!message?.chat || !text) continue;
        const match = text.match(/^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]+)/);
        if (!match || match[1] !== ticket) continue;

        const chatId = String(message.chat.id);
        const sender = message.from;
        connectedChatId = chatId;
        connectedName = [
          sender?.first_name,
          sender?.last_name,
        ].filter(Boolean).join(" ").trim()
          || sender?.username
          || message.chat.title
          || message.chat.username
          || chatId;
        status = "connected";
        qrCodeData = "";
        qrLink = "";
        ticket = "";
        error = "";
        stopPolling();
        await updateExtConfig({ defaultChatId: chatId, botUsername });
        await setSetting("telegram_linked", "1");
        try {
          await telegramApi(token, "sendMessage", {
            chat_id: chatId,
            text: "✅ AI Office connected to Telegram.",
            disable_web_page_preview: true,
          });
        } catch {
          // The connection is already linked; confirmation message is optional.
        }
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/webhook/i.test(msg)) {
        try {
          await telegramApi(token, "deleteWebhook", { drop_pending_updates: false });
        } catch {
          // ignore
        }
      } else {
        error = msg;
      }
    } finally {
      pollBusy = false;
    }
  }

  function startPolling(token: string) {
    stopPolling();
    polling = true;
    pollTimer = setInterval(() => { void pollOnce(token); }, 2000);
    pollTimer.unref?.();
  }

  async function startQr(token: string) {
    stopPolling();
    status = "initializing";
    error = "";
    qrCodeData = "";
    qrLink = "";
    ticket = `office_${randomBytes(8).toString("hex")}`;
    const link = `https://t.me/${botUsername}?start=${ticket}`;
    qrLink = link;
    qrCodeData = await qrcode.toDataURL(link, { margin: 1, width: 280 });

    try {
      const last = await telegramApi(token, "getUpdates", { offset: -1, limit: 1 });
      if (Array.isArray(last) && last.length) {
        const lastId = Number(last[last.length - 1]?.update_id);
        updateOffset = Number.isFinite(lastId) ? lastId + 1 : 0;
      } else {
        updateOffset = 0;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/webhook/i.test(msg)) {
        await telegramApi(token, "deleteWebhook", { drop_pending_updates: false });
        updateOffset = 0;
      } else {
        throw err;
      }
    }

    status = "qr_ready";
    startPolling(token);
  }

  async function verifyBot(token: string): Promise<string> {
    const me = await telegramApi(token, "getMe");
    const username = String(me?.username ?? "").replace(/^@/, "");
    if (!username) throw new Error("Telegram bot username is missing in the getMe response");
    return username;
  }

  // Reconnect a previously linked Telegram chat after a server restart.
  async function autoReconnect() {
    if (!db || !config || config.NODE_ENV === "test") return;
    try {
      const [linked] = await rows<{ value: string }>(db,
        "SELECT value FROM settings WHERE name='telegram_linked'");
      if (linked?.value !== "1") return;
      const token = await resolveToken();
      if (!token) return;
      botUsername = await verifyBot(token);
      const cfg = await readExtConfig();
      const chatId = typeof cfg.defaultChatId === "string" ? cfg.defaultChatId.trim() : "";
      if (!chatId) return;
      connectedChatId = chatId;
      connectedName = typeof cfg.botUsername === "string" ? cfg.botUsername : "";
      status = "connected";
    } catch {
      status = "disconnected";
    }
  }
  if (db && config && config.NODE_ENV !== "test") void autoReconnect();

  router.get("/status", async (_req, res) => {
    const token = await resolveToken();
    res.json({
      status,
      qr: qrCodeData,
      link: qrLink,
      botUsername,
      ticket: status === "qr_ready" ? ticket : "",
      chatId: connectedChatId,
      chatName: connectedName,
      tokenSet: Boolean(token),
      error,
    });
  });

  router.post("/connect", async (req, res) => {
    const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    try {
      if (rawToken) {
        botUsername = await verifyBot(rawToken);
        await saveTokenToExtension(rawToken);
        if (status === "connected") {
          stopPolling();
          connectedChatId = "";
          connectedName = "";
          status = "disconnected";
        }
      } else {
        if (status === "connected" && connectedChatId) {
          res.json({ ok: true, status });
          return;
        }
        const token = await resolveToken();
        if (!token) {
          res.status(400).json({ error: "Telegram bot token is required. Create a bot with @BotFather and paste its token." });
          return;
        }
        botUsername = await verifyBot(token);
      }

      const token = await resolveToken();
      if (!token) {
        res.status(400).json({ error: "Telegram bot token is required. Create a bot with @BotFather and paste its token." });
        return;
      }
      await startQr(token);
      res.json({ ok: true, status, botUsername, ticket, link: qrLink });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate Telegram QR code";
      res.status(400).json({ error: msg });
    }
  });

  router.post("/restart", async (_req, res) => {
    try {
      const token = await resolveToken();
      if (!token) {
        res.status(400).json({ error: "Telegram bot token is required. Create a bot with @BotFather and paste its token." });
        return;
      }
      botUsername = await verifyBot(token);
      await startQr(token);
      res.json({ ok: true, status, botUsername, ticket, link: qrLink });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to refresh Telegram QR code";
      res.status(400).json({ error: msg });
    }
  });

  router.post("/disconnect", async (_req, res) => {
    stopPolling();
    status = "disconnected";
    qrCodeData = "";
    qrLink = "";
    ticket = "";
    connectedChatId = "";
    connectedName = "";
    error = "";
    await setSetting("telegram_linked", "0");
    await updateExtConfig({ defaultChatId: "" });
    res.json({ ok: true, status });
  });

  router.post("/send", async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const rawChat = typeof req.body?.chatId === "string"
      ? req.body.chatId.trim()
      : typeof req.body?.chat_id === "string" ? req.body.chat_id.trim() : "";
    if (!message) {
      res.status(400).json({ error: "message is required" });
      return;
    }
    const token = await resolveToken();
    if (!token) {
      res.status(400).json({ error: "Telegram bot token is not configured yet." });
      return;
    }
    const cfg = await readExtConfig();
    const chatId = rawChat
      || connectedChatId
      || (typeof cfg.defaultChatId === "string" ? cfg.defaultChatId.trim() : "");
    if (!chatId) {
      res.status(400).json({ error: "chatId is required. Scan the QR code first or enter a chat ID." });
      return;
    }
    try {
      const result = await telegramApi(token, "sendMessage", {
        chat_id: chatId,
        text: message,
        disable_web_page_preview: true,
      });
      res.json({ ok: true, messageId: result?.message_id ?? null, chatId });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to send Telegram message" });
    }
  });

  return router;
}
