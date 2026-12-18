import { Router } from "express";
import pkg from "whatsapp-web.js";
const { Client, LocalAuth } = pkg;
import qrcode from "qrcode";

export function createWhatsAppExtensionRouter() {
  const router = Router();
  let client: any = null;
  let qrCodeData = "";
  let clientStatus = "disconnected"; // disconnected, qr_ready, connected

  // Initialize WhatsApp client
  function initClient() {
    if (client) return;
    clientStatus = "initializing";
    client = new Client({
      authStrategy: new LocalAuth({ clientId: "ai-office-whatsapp" }),
      puppeteer: {
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox"]
      }
    });

    client.on("qr", async (qr: string) => {
      try {
        qrCodeData = await qrcode.toDataURL(qr);
        clientStatus = "qr_ready";
      } catch (e) {
        console.error("Failed to generate QR code", e);
      }
    });

    client.on("ready", () => {
      clientStatus = "connected";
      qrCodeData = "";
      console.log("WhatsApp Web Client is ready!");
    });

    client.on("message", async (msg: any) => {
      try {
        // When an incoming message arrives via whatsapp-web.js
        // We can optionally ingest it into the office cases system if db/config is accessible, or log it
        console.log("WhatsApp message received from:", msg.from, msg.body);
      } catch (e) {
        console.error("Failed to handle incoming WhatsApp message", e);
      }
    });

    client.on("auth_failure", (msg: string) => {
      clientStatus = "disconnected";
      console.error("WhatsApp Auth failure", msg);
    });

    client.on("disconnected", (reason: string) => {
      clientStatus = "disconnected";
      console.log("WhatsApp disconnected:", reason);
      client = null;
    });

    client.initialize().catch((err: any) => {
      console.error("Failed to initialize WhatsApp client:", err);
      clientStatus = "disconnected";
      client = null;
    });
  }

  router.get("/status", (_req, res) => {
    res.json({ status: clientStatus, qr: qrCodeData });
  });

  router.post("/connect", (_req, res) => {
    if (!client) {
      initClient();
    }
    res.json({ ok: true, status: clientStatus });
  });

  router.post("/send", async (req, res) => {
    const { phone, message } = req.body;
    if (!phone || !message) {
      return res.status(400).json({ error: "phone and message required" });
    }
    if (clientStatus !== "connected") {
      return res.status(400).json({ error: "WhatsApp is not connected yet. Scan QR first." });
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
