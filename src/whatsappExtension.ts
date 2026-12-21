import { Router } from "express";
import pkg from "whatsapp-web.js";
const { Client, LocalAuth } = pkg;
import qrcode from "qrcode";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { ingestWhatsAppMessage } from "./whatsapp.js";

/**
 * WhatsApp Web (linked-device) QR session.
 * This only manages WhatsApp chats inside the Node process - it is completely
 * separate from the AI Office sign-in / session cookie.
 */
export function createWhatsAppExtensionRouter(db?: Db, config?: Config) {
  const router = Router();
  let client: any = null;
  let qrCodeData = "";
  let clientStatus = "disconnected"; // disconnected | initializing | qr_ready | connected
  let starting = false;
  let flushing = false;
  const sessionDir = join(process.cwd(), ".wwebjs_auth", "session-ai-office-whatsapp");

  function setLinked(value: boolean) {
    if (!db) return;
    void exec(db, "INSERT INTO settings(name,value) VALUES('whatsapp_linked',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      [value ? "1" : "0"]).catch(() => {});
  }

  function setUnlinked(value: boolean) {
    if (!db) return;
    void exec(db, "INSERT INTO settings(name,value) VALUES('whatsapp_unlinked',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      [value ? "1" : "0"]).catch(() => {});
  }

  function resetClient() {
    const old = client;
    client = null;
    qrCodeData = "";
    starting = false;
    if (old) {
      try {
        Promise.resolve(old.destroy()).catch(() => {});
      } catch {
        // ignore destroy errors on an already dead browser
      }
    }
  }

  /** Send any messages queued by the worker's send_whatsapp action through the linked phone. */
  async function flushOutbox() {
    if (!db || flushing || clientStatus !== "connected" || !client) return;
    flushing = true;
    try {
      const pending = await rows<{ id: number; to_phone: string; body: string }>(db,
        "SELECT id,to_phone,body FROM whatsapp_outbox WHERE status='pending' ORDER BY id LIMIT 10");
      for (const item of pending) {
        try {
          const digits = item.to_phone.replace(/[^0-9]/g, "");
          if (!digits) throw new Error("recipient phone number is missing digits");
          // A saved JID (phone@c.us or privacy@lid) targets the exact chat; a
          // bare number becomes a normal phone chat.
          const target = item.to_phone.includes("@") ? item.to_phone : `${digits}@c.us`;
          const result = await client.sendMessage(target, item.body);
          const id = result?.id?._serialized ?? result?.id?.id ?? "sent";
          await exec(db, "UPDATE whatsapp_outbox SET status='sent', note=?, updated_at=datetime('now') WHERE id=?",
            [`whatsapp message ${id}`, item.id]);
        } catch (error) {
          const note = error instanceof Error ? error.message : String(error);
          await exec(db, "UPDATE whatsapp_outbox SET status='failed', note=?, updated_at=datetime('now') WHERE id=?",
            [note.slice(0, 500), item.id]);
        }
      }
    } catch (error) {
      console.error("Failed to flush WhatsApp outbox:", error);
    } finally {
      flushing = false;
    }
  }

  // Initialize WhatsApp client
  function initClient() {
    if (client || starting) return;
    starting = true;
    clientStatus = "initializing";

    let c: any;
    try {
      c = new Client({
        authStrategy: new LocalAuth({ clientId: "ai-office-whatsapp" }),
        authTimeoutMs: 60_000,
        puppeteer: {
          headless: true,
          args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
        },
      });
    } catch (err) {
      console.error("Failed to create WhatsApp client:", err);
      starting = false;
      clientStatus = "disconnected";
      return;
    }
    client = c;

    c.on("qr", async (qr: string) => {
      try {
        qrCodeData = await qrcode.toDataURL(qr);
        clientStatus = "qr_ready";
        setLinked(false);
      } catch (e) {
        console.error("Failed to generate QR code", e);
      }
    });

    c.on("ready", () => {
      clientStatus = "connected";
      qrCodeData = "";
      starting = false;
      setLinked(true);
      setUnlinked(false);
      console.log("WhatsApp Web Client is ready!");
      void flushOutbox();
    });

    c.on("authenticated", () => {
      console.log("WhatsApp Client authenticated!");
    });

    c.on("auth_failure", (msg: string) => {
      console.error("WhatsApp Auth failure", msg);
      setLinked(false);
      if (client === c) resetClient();
      clientStatus = "disconnected";
    });

    c.on("disconnected", (reason: string) => {
      console.log("WhatsApp disconnected:", reason);
      setLinked(false);
      if (client === c) resetClient();
      clientStatus = "disconnected";
    });

    // A stray 'error' event on an EventEmitter would otherwise throw and kill Node.
    c.on("error", (err: unknown) => {
      console.error("WhatsApp client error:", err);
    });

    c.on("message", async (msg: any) => {
      try {
        console.log(`WhatsApp event: from=${msg.from ?? ""} fromMe=${Boolean(msg.fromMe)} type=${msg.type ?? "text"} media=${Boolean(msg.hasMedia)}`);
        if (!db || !config) {
          console.log("WhatsApp message received (no database connected):", msg.from);
          return;
        }
        if (msg.fromMe || msg.isStatus) return;
        const fromRaw = String(msg.from ?? "");
        if (!fromRaw || fromRaw.endsWith("@g.us") || fromRaw.endsWith("@broadcast")) return;
        const text = typeof msg.body === "string" ? msg.body.trim() : "";
        const body = text || (msg.hasMedia ? `[${msg.type || "media"} received]` : "");
        if (!body) return;
        // Direct chats normally arrive as <phone>@c.us. Newer WhatsApp builds can
        // use privacy LIDs, so resolve the real phone-number JID when possible.
        // When a LID cannot be resolved we keep the LID JID as the reply address:
        // replying to that JID still reaches the same chat, while inventing a
        // phone number could message the wrong person.
        const lidDigits = fromRaw.replace(/@.*$/, "");
        let phone = fromRaw;
        const attached = [msg._data?.senderPn, msg._data?.sender_pn, msg._data?.fromPn];
        const attachedJid = attached.find((value) => typeof value === "string" && value.endsWith("@c.us"));
        if (typeof attachedJid === "string") {
          phone = attachedJid;
        } else if (fromRaw.endsWith("@lid")) {
          try {
            const contact = await msg.getContact?.();
            const contactId = contact?.id;
            if (contactId?.server === "c.us" && contactId?.user) {
              phone = `${contactId.user}@c.us`;
            } else {
              const number = String(contact?.number ?? "").replace(/[^0-9]/g, "");
              if (number && number !== lidDigits) phone = `${number}@c.us`;
            }
          } catch {
            // Keep the LID JID; the report is still recorded and can be replied to.
          }
        }
        const messageId = String(msg.id?._serialized ?? msg.id?.id ?? `wweb-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        const name = String(msg._data?.notifyName ?? msg.notifyName ?? msg._data?.pushName ?? "").trim().slice(0, 120);
        const caseId = await ingestWhatsAppMessage(db, { messageId, from: phone, name, body: body.slice(0, 4000) },
          { floor: config.WHATSAPP_FLOOR, actor: "whatsapp-web" });
        console.log(caseId ? `WhatsApp report stored as case #${caseId}` : `WhatsApp duplicate message ignored: ${messageId}`);
      } catch (e) {
        console.error("Failed to ingest incoming WhatsApp message", e);
      }
    });

    // whatsapp-web.js has internal async event handlers that can reject with
    // "auth timeout" when the QR expires. Catch it here so it can never crash
    // the web server.
    Promise.resolve()
      .then(() => c.initialize())
      .catch((err: any) => {
        console.error("WhatsApp initialization failed:", err);
        if (client === c) resetClient();
        clientStatus = "disconnected";
        starting = false;
        setLinked(false);
      });
  }

  // Reconnect an already-linked phone automatically after a server restart.
  // The browser profile is the source of truth: a saved profile can exist even
  // when the settings flag was never written by an older build. Only an
  // explicit unlink (which removes the profile and sets the flag to "0") skips it.
  const hasSavedSession = () => existsSync(join(sessionDir, "Default"));
  if (db && config && config.NODE_ENV !== "test" && hasSavedSession()) {
    void rows<{ value: string }>(db, "SELECT value FROM settings WHERE name='whatsapp_unlinked'")
      .then((found) => {
        if (found[0]?.value !== "1") {
          console.log("WhatsApp Web saved session found; reconnecting…");
          setLinked(true);
          initClient();
        }
      })
      .catch(() => {});
  }

  // Outbox drain for replies produced by background workers in another process.
  if (db) {
    const timer = setInterval(() => void flushOutbox(), 2000);
    timer.unref();
  }

  router.get("/status", (_req, res) => {
    res.json({ status: clientStatus, qr: qrCodeData });
  });

  router.post("/connect", (_req, res) => {
    setUnlinked(false);
    if (clientStatus === "connected") {
      return void res.json({ ok: true, status: clientStatus });
    }
    if (clientStatus === "disconnected") {
      resetClient();
      initClient();
    }
    res.json({ ok: true, status: clientStatus });
  });

  // Force a brand-new QR (e.g. the previous code expired).
  router.post("/restart", (_req, res) => {
    setUnlinked(false);
    resetClient();
    initClient();
    res.json({ ok: true, status: clientStatus });
  });

  // Unlink the WhatsApp Web session and close the background browser.
  // Does NOT touch the AI Office sign-in session.
  router.post("/disconnect", (_req, res) => {
    const old = client;
    client = null;
    qrCodeData = "";
    starting = false;
    clientStatus = "disconnected";
    setLinked(false);
    setUnlinked(true);
    void Promise.resolve()
      .then(() => old?.logout?.())
      .catch(() => {})
      .finally(() => {
        try { old?.destroy?.(); } catch { /* already closed */ }
        const remove = (left = 1) => {
          try { rmSync(sessionDir, { recursive: true, force: true }); }
          catch { if (left > 0) setTimeout(() => remove(left - 1), 1500).unref(); }
        };
        remove();
      });
    res.json({ ok: true, status: clientStatus });
  });

  router.post("/send", async (req, res) => {
    const { phone, message } = req.body ?? {};
    if (typeof phone !== "string" || typeof message !== "string" || !phone.trim() || !message.trim()) {
      return void res.status(400).json({ error: "phone and message required" });
    }
    if (clientStatus !== "connected" || !client) {
      return void res.status(400).json({ error: "WhatsApp is not connected yet. Scan QR first." });
    }

    try {
      // Format phone number to WhatsApp ID format (e.g., 1234567890@c.us)
      const formattedPhone = phone.includes("@c.us") ? phone : `${phone.replace(/[^0-9]/g, "")}@c.us`;
      const response = await client.sendMessage(formattedPhone, message);
      res.json({ ok: true, response });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to send message" });
    }
  });

  return router;
}
