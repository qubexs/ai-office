import { Router } from "express";
import pkg from "whatsapp-web.js";
const { Client, LocalAuth } = pkg;
import qrcode from "qrcode";
import { restoreIsConnected } from "./puppeteerCompat.js";

import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { extensionActive } from "./extensions.js";
import { ingestWhatsAppMessage } from "./whatsapp.js";

restoreIsConnected();

/**
 * Build candidate international numbers for WhatsApp's number lookup.
 * A number already in international format is used as-is. A local number
 * starting with 0 uses WHATSAPP_DEFAULT_COUNTRY_CODE or the cached country code
 * when known; otherwise it tries 1-3 digit prefixes from the linked phone.
 */
export function whatsappPhoneCandidates(
  rawDigits: string,
  linkedPhone: string,
  envCountryCode = "",
  cachedCountryCode = "",
): string[] {
  const digits = rawDigits.replace(/[^0-9]/g, "");
  if (!digits) return [];
  if (!digits.startsWith("0")) return [digits];
  const local = digits.replace(/^0+/, "");
  if (!local) return [];
  const envCc = envCountryCode.replace(/[^0-9]/g, "");
  const cc = envCc || cachedCountryCode.replace(/[^0-9]/g, "");
  if (cc) return [cc + local];
  const me = linkedPhone.replace(/[^0-9]/g, "");
  const candidates: string[] = [];
  for (const len of [2, 1, 3]) {
    const prefix = me.slice(0, len);
    if (prefix.length === len) candidates.push(prefix + local);
  }
  return candidates;
}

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
  let reconnectTimer: NodeJS.Timeout | null = null;
  let initWatchdog: NodeJS.Timeout | null = null;
  let inferredCountryCode = "";
  const sessionDir = join(process.cwd(), ".wwebjs_auth", "session-ai-office-whatsapp");

  function clearWatchdog() {
    if (initWatchdog) {
      clearTimeout(initWatchdog);
      initWatchdog = null;
    }
  }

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

  /** Close the current browser and wait for Chromium to release its profile lock. */
  async function resetClient() {
    clearWatchdog();
    const old = client;
    client = null;
    qrCodeData = "";
    starting = false;
    if (old) {
      try {
        await Promise.race([
          Promise.resolve(old.destroy()).catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 8000)),
        ]);
      } catch {
        // ignore destroy errors on an already dead browser
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  /**
   * Resolve a phone number to the WhatsApp ID the linked account can actually
   * send to. Local numbers (leading 0) are converted to international format
   * using WHATSAPP_DEFAULT_COUNTRY_CODE or the country code of the linked phone.
   * Bare @c.us IDs are verified through WhatsApp's number lookup so privacy/LID
   * chats work instead of failing with a cryptic web-app error.
   */
  async function resolveRecipient(raw: string): Promise<{ target: string; digits: string }> {
    const value = raw.trim();
    if (!value) throw new Error("Recipient phone number is empty.");
    // Saved JIDs (e.g. 60123@c.us or a privacy @lid) target the exact chat.
    if (value.includes("@")) return { target: value, digits: value.replace(/[^0-9]/g, "") };
    const digits = value.replace(/[^0-9]/g, "");
    if (!digits) throw new Error("Recipient phone number is missing digits.");
    if (!client) throw new Error("WhatsApp is not connected.");

    const envCc = (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE ?? "").replace(/[^0-9]/g, "");
    const linked = String(client?.info?.wid?.user ?? "");
    const candidates = whatsappPhoneCandidates(digits, linked, envCc, inferredCountryCode);
    if (candidates.length === 0) throw new Error("Recipient phone number is missing digits.");

    if (typeof client.getNumberId === "function") {
      for (const candidate of candidates) {
        try {
          const id = await client.getNumberId(candidate);
          if (!id) continue;
          if (digits.startsWith("0") && !envCc && !inferredCountryCode) {
            const local = digits.replace(/^0+/, "");
            const ccLen = candidate.length - local.length;
            if (ccLen > 0) inferredCountryCode = candidate.slice(0, ccLen);
          }
          const target = id._serialized ?? `${id.user ?? candidate}@${id.server ?? "c.us"}`;
          return { target, digits: candidate };
        } catch {
          // try the next country-code candidate
        }
      }
    } else {
      return { target: `${digits}@c.us`, digits };
    }

    const hint = digits.startsWith("0")
      ? "Use the full international format (for example 60123456789) or set WHATSAPP_DEFAULT_COUNTRY_CODE."
      : "Check the number and country code.";
    throw new Error(`Number ${value} is not on WhatsApp. ${hint}`);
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
          const resolved = await resolveRecipient(item.to_phone);
          const result = await client.sendMessage(resolved.target, item.body);
          if (!result) throw new Error(`WhatsApp did not create a message for ${resolved.digits || resolved.target}.`);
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

  /** Retry a dropped linked-device connection unless the user unlinked on purpose. */
  function scheduleReconnect() {
    if (!db || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!db) return;
      void rows<{ value: string }>(db, "SELECT value FROM settings WHERE name='whatsapp_unlinked'")
        .then((found) => {
          if (found[0]?.value !== "1" && !client && clientStatus !== "connected") {
            console.log("WhatsApp reconnecting after connection loss…");
            initClient();
          }
        })
        .catch(() => {});
    }, 10_000);
    reconnectTimer.unref?.();
  }

  // Initialize WhatsApp client
  function initClient() {
    if (client || starting) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    starting = true;
    clientStatus = "initializing";

    const start = () => {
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

    // whatsapp-web.js can be slow or stall during startup (authenticated but
    // READY never fires, so no message listeners get attached). Initial sync
    // with many chats can legitimately take a couple of minutes, so only give
    // up and restart the browser after 4 minutes without READY.
    initWatchdog = setTimeout(() => {
      if (client === c && clientStatus === "initializing") {
        console.warn("WhatsApp initialization is stuck (no ready event); restarting browser…");
        void resetClient().then(() => {
          if (clientStatus !== "connected") initClient();
        });
      }
    }, 240_000);
    initWatchdog.unref?.();

    c.on("qr", async (qr: string) => {
      try {
        clearWatchdog();
        qrCodeData = await qrcode.toDataURL(qr);
        clientStatus = "qr_ready";
        setLinked(false);
      } catch (e) {
        console.error("Failed to generate QR code", e);
      }
    });

    c.on("ready", () => {
      clearWatchdog();
      clientStatus = "connected";
      qrCodeData = "";
      starting = false;
      setLinked(true);
      setUnlinked(false);
      const me = c.info?.wid?._serialized ?? c.info?.wid?.user ?? "unknown";
      const name = c.info?.pushname ?? "";
      console.log(`WhatsApp Web Client is ready! linked=${me} name=${name}`);
      void flushOutbox();
      void catchUp();
    });

    c.on("authenticated", () => {
      console.log("WhatsApp Client authenticated!");
    });

    c.on("change_state", (state: string) => {
      console.log("WhatsApp connection state:", state);
    });

    c.on("auth_failure", (msg: string) => {
      console.error("WhatsApp Auth failure", msg);
      clearWatchdog();
      setLinked(false);
      if (client === c) void resetClient();
      clientStatus = "disconnected";
      scheduleReconnect();
    });

    c.on("disconnected", (reason: string) => {
      console.log("WhatsApp disconnected:", reason);
      clearWatchdog();
      setLinked(false);
      if (client === c) void resetClient();
      clientStatus = "disconnected";
      scheduleReconnect();
    });

    // A stray 'error' event on an EventEmitter would otherwise throw and kill Node.
    c.on("error", (err: unknown) => {
      console.error("WhatsApp client error:", err);
    });

    const handled = new Set<string>();
    const handleMessage = async (msg: any, source: string) => {
      try {
        const rawId = String(msg?.id?._serialized ?? msg?.id?.id ?? "");
        if (rawId) {
          if (handled.has(rawId)) return;
          handled.add(rawId);
          if (handled.size > 500) {
            const first = handled.values().next().value;
            if (first) handled.delete(first);
          }
        }
        console.log(`WhatsApp ${source}: from=${msg.from ?? ""} to=${msg.to ?? ""} fromMe=${Boolean(msg.fromMe)} type=${msg.type ?? "text"} media=${Boolean(msg.hasMedia)}`);
        if (!db || !config) {
          console.log("WhatsApp message received (no database connected):", msg.from);
          return;
        }
        if (!(await extensionActive(db, "whatsapp"))) return;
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
    };

    // Reports that arrived while the browser was offline or still starting up
    // stay unread in WhatsApp Web; read them once so they are not lost.
    const catchUp = async () => {
      if (!db || !config || client !== c) return;
      try {
        const chats = await c.getChats();
        let fetched = 0;
        for (const chat of chats ?? []) {
          if (!chat?.unreadCount) continue;
          const id = String(chat.id?._serialized ?? "");
          if (!id || id.endsWith("@g.us") || id.endsWith("@broadcast") || id.includes("newsletter")) continue;
          const msgs = await chat.fetchMessages({ limit: Math.min(Number(chat.unreadCount) + 5, 20) });
          fetched += msgs.length;
          for (const m of msgs) await handleMessage(m, "catch-up");
        }
        if (fetched) console.log(`WhatsApp catch-up checked ${fetched} unread message(s)`);
      } catch (e) {
        console.error("WhatsApp catch-up failed:", e);
      }
    };

    // Listen on both events and dedupe by message id. "message" only fires for
    // incoming chats; "message_create" also fires for the linked phone's own
    // messages (logged, then ignored as fromMe) and gives a fallback if a
    // WhatsApp Web build fails to emit "message".
    c.on("message", (msg: any) => { void handleMessage(msg, "message"); });
    c.on("message_create", (msg: any) => { void handleMessage(msg, "message_create"); });

    // whatsapp-web.js has internal async event handlers that can reject with
    // "auth timeout" when the QR expires. Catch it here so it can never crash
    // the web server.
    Promise.resolve()
      .then(() => c.initialize())
      .catch((err: any) => {
        console.error("WhatsApp initialization failed:", err);
        if (client === c) void resetClient();
        clientStatus = "disconnected";
        starting = false;
        setLinked(false);
        scheduleReconnect();
      });
    };

    if (db) {
      void extensionActive(db, "whatsapp").then((active) => {
        if (!active) {
          console.log("WhatsApp extension is turned off in Settings → Integrations; skipping connection.");
          starting = false;
          clientStatus = "disconnected";
          return;
        }
        start();
      }).catch(() => start());
    } else {
      start();
    }
  }

  // Reconnect an already-linked phone automatically after a server restart.
  // The browser profile is the source of truth: a saved profile can exist even
  // when the settings flag was never written by an older build. Only an
  // explicit unlink (which removes the profile and sets the flag to "0") skips it.
  const hasSavedSession = () => existsSync(join(sessionDir, "Default"));
  if (db && config && config.NODE_ENV !== "test" && hasSavedSession()) {
    void Promise.all([
      extensionActive(db, "whatsapp"),
      rows<{ value: string }>(db, "SELECT value FROM settings WHERE name='whatsapp_unlinked'"),
    ])
      .then(([active, found]) => {
        if (active && found[0]?.value !== "1") {
          console.log("WhatsApp Web saved session found; reconnecting…");
          setLinked(true);
          initClient();
        }
      })
      .catch(() => {});
  }

  // Outbox drain for replies produced by background workers in another process.
  // Also watch the extension's active switch so disabling WhatsApp in Settings
  // closes the linked browser and stops receiving/sending messages.
  if (db) {
    let lastActive: boolean | null = null;
    const checkExtensionState = async () => {
      try {
        const active = await extensionActive(db, "whatsapp");
        if (lastActive === active) return;
        const wasKnown = lastActive !== null;
        lastActive = active;
        if (!wasKnown) return;
        if (!active) {
          console.log("WhatsApp extension disabled in Settings; closing linked session.");
          if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
          }
          await resetClient();
          clientStatus = "disconnected";
          setLinked(false);
          return;
        }
        const [unlinked] = await rows<{ value: string }>(db, "SELECT value FROM settings WHERE name='whatsapp_unlinked'");
        if (!client && !starting && unlinked?.value !== "1" && hasSavedSession()) {
          console.log("WhatsApp extension enabled in Settings; reconnecting saved session…");
          initClient();
        }
      } catch {
        // ignore transient database errors while polling
      }
    };
    void checkExtensionState();
    const timer = setInterval(() => {
      void checkExtensionState();
      void flushOutbox();
    }, 2000);
    timer.unref();
  }

  router.get("/status", async (_req, res) => {
    const me = client?.info?.wid?._serialized ?? client?.info?.wid?.user ?? null;
    const enabled = db ? await extensionActive(db, "whatsapp").catch(() => true) : true;
    res.json({ status: clientStatus, qr: qrCodeData, me, name: client?.info?.pushname ?? null, extensionActive: enabled });
  });

  router.post("/connect", async (_req, res) => {
    if (db && !(await extensionActive(db, "whatsapp"))) {
      res.status(403).json({ error: "WhatsApp extension is inactive. Enable it in Settings → Integrations." });
      return;
    }
    setUnlinked(false);
    if (clientStatus === "connected") {
      return void res.json({ ok: true, status: clientStatus });
    }
    if (clientStatus === "disconnected") {
      await resetClient();
      initClient();
    }
    res.json({ ok: true, status: clientStatus });
  });

  // Force a brand-new QR (e.g. the previous code expired).
  router.post("/restart", async (_req, res) => {
    if (db && !(await extensionActive(db, "whatsapp"))) {
      res.status(403).json({ error: "WhatsApp extension is inactive. Enable it in Settings → Integrations." });
      return;
    }
    setUnlinked(false);
    await resetClient();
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

  // Resolve a phone number to the WhatsApp chat that would be messaged,
  // without sending anything. Useful for checking local/international format.
  router.post("/resolve", async (req, res) => {
    const { phone } = req.body ?? {};
    if (typeof phone !== "string" || !phone.trim()) {
      return void res.status(400).json({ error: "phone required" });
    }
    if (clientStatus !== "connected" || !client) {
      return void res.status(400).json({ error: "WhatsApp is not connected yet. Scan QR first." });
    }
    try {
      const resolved = await resolveRecipient(phone);
      res.json({ ok: true, ...resolved });
    } catch (e: any) {
      console.error("[whatsapp] resolve failed:", e?.message ?? e);
      res.status(400).json({ error: e?.message || "Could not resolve phone number" });
    }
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
      const resolved = await resolveRecipient(phone);
      const response = await client.sendMessage(resolved.target, message);
      if (!response) throw new Error("WhatsApp did not create the message. The number may not be on WhatsApp.");
      console.log(`[whatsapp] message sent to ${resolved.digits || resolved.target}`);
      res.json({ ok: true, to: resolved.target, response });
    } catch (e: any) {
      console.error("[whatsapp] send failed:", e?.message ?? e);
      res.status(500).json({ error: e?.message || "Failed to send message" });
    }
  });

  return router;
}
