import { Router } from "express";
import pkg from "whatsapp-web.js";
const { Client, LocalAuth } = pkg;
import qrcode from "qrcode";

/**
 * WhatsApp Web (linked-device) QR session.
 * This only manages WhatsApp chats inside the Node process - it is completely
 * separate from the AI Office sign-in / session cookie.
 */
export function createWhatsAppExtensionRouter() {
  const router = Router();
  let client: any = null;
  let qrCodeData = "";
  let clientStatus = "disconnected"; // disconnected | initializing | qr_ready | connected
  let starting = false;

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
      } catch (e) {
        console.error("Failed to generate QR code", e);
      }
    });

    c.on("ready", () => {
      clientStatus = "connected";
      qrCodeData = "";
      starting = false;
      console.log("WhatsApp Web Client is ready!");
    });

    c.on("authenticated", () => {
      console.log("WhatsApp Client authenticated!");
    });

    c.on("auth_failure", (msg: string) => {
      console.error("WhatsApp Auth failure", msg);
      if (client === c) resetClient();
      clientStatus = "disconnected";
    });

    c.on("disconnected", (reason: string) => {
      console.log("WhatsApp disconnected:", reason);
      if (client === c) resetClient();
      clientStatus = "disconnected";
    });

    // A stray 'error' event on an EventEmitter would otherwise throw and kill Node.
    c.on("error", (err: unknown) => {
      console.error("WhatsApp client error:", err);
    });

    c.on("message", async (msg: any) => {
      try {
        console.log("WhatsApp message received from:", msg.from, msg.body);
      } catch (e) {
        console.error("Failed to handle incoming WhatsApp message", e);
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
      });
  }

  router.get("/status", (_req, res) => {
    res.json({ status: clientStatus, qr: qrCodeData });
  });

  router.post("/connect", (_req, res) => {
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
    resetClient();
    initClient();
    res.json({ ok: true, status: clientStatus });
  });

  // Unlink the WhatsApp Web session and close the background browser.
  // Does NOT touch the AI Office sign-in session.
  router.post("/disconnect", (_req, res) => {
    const old = client;
    resetClient();
    clientStatus = "disconnected";
    if (old) {
      try {
        Promise.resolve(old.logout()).catch(() => {});
      } catch {
        // ignore
      }
    }
    res.json({ ok: true, status: clientStatus });
  });

  router.post("/send", async (req, res) => {
    const { phone, message } = req.body ?? {};
    if (!phone || !message) {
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
