import { Router } from "express";
import qrcode from "qrcode";
import type { Config } from "./config.js";
import { exec, rows, type Db } from "./db.js";
import { seal } from "./secrets.js";

const DEFAULT_API_BASE = "https://discord.com/api/v10";
// View Channels (1024) + Send Messages (2048) + Embed Links (16384).
const INVITE_PERMISSIONS = "19456";
// Guild text (0) and announcement (5) channels can receive messages.
const SENDABLE_CHANNEL_TYPES = new Set([0, 5]);

interface DiscordExtensionRow {
  id: number;
  token: string;
  config: string;
  active: number;
}

interface DiscordUser {
  id: string;
  username: string;
}

interface DiscordGuild {
  id: string;
  name?: string;
}

interface DiscordChannel {
  id: string;
  name?: string;
  type?: number;
  position?: number;
}

export interface LinkedDiscordChannel {
  id: string;
  name: string;
  type: number;
  position: number;
}

/**
 * Discord extension QR pairing.
 * The QR code opens Discord's bot authorization page. After the bot is added
 * to a server, the poller detects the new guild, picks its first text channel,
 * saves it to the Discord extension config and marks the session connected.
 */
export function createDiscordExtensionRouter(db?: Db, config?: Config) {
  const router = Router();

  let status = "disconnected"; // disconnected | initializing | qr_ready | connected
  let qrCodeData = "";
  let inviteLink = "";
  let botId = "";
  let botUsername = "";
  let connectedGuildId = "";
  let connectedGuildName = "";
  let connectedChannelId = "";
  let connectedChannelName = "";
  let linkedChannels: LinkedDiscordChannel[] = [];
  let error = "";
  let polling = false;
  let pollBusy = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    polling = false;
    pollBusy = false;
    generation += 1;
  }

  async function getDiscordExt(): Promise<DiscordExtensionRow | undefined> {
    if (!db) return undefined;
    const [row] = await rows<DiscordExtensionRow>(db,
      "SELECT id,token,config,active FROM extensions WHERE key='discord'");
    return row;
  }

  async function readExtConfig(): Promise<Record<string, unknown>> {
    const ext = await getDiscordExt();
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
    const ext = await getDiscordExt();
    if (!ext) return;
    const next = { ...(await readExtConfig()), ...patch };
    await exec(db, "UPDATE extensions SET config=?, updated_at=datetime('now') WHERE id=?",
      [seal(JSON.stringify(next)), ext.id]);
  }

  async function saveTokenToExtension(token: string) {
    if (!db) return;
    const ext = await getDiscordExt();
    if (!ext) return;
    const changed = ext.token !== token;
    await exec(db, "UPDATE extensions SET token=?, active=1, updated_at=datetime('now') WHERE id=?",
      [seal(token), ext.id]);
    if (changed) {
      await updateExtConfig({
        applicationId: "", botUsername: "",
        guildId: "", guildName: "",
        defaultChannelId: "", channelId: "", channelName: "",
      });
    }
  }

  async function setSetting(name: string, value: string) {
    if (!db) return;
    await exec(db,
      "INSERT INTO settings(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
      [name, value]);
  }

  async function resolveToken(): Promise<string> {
    if (config?.DISCORD_BOT_TOKEN) return config.DISCORD_BOT_TOKEN;
    const ext = await getDiscordExt();
    if (!ext) return "";
    if (ext.token) return ext.token.trim();
    const cfg = await readExtConfig();
    return typeof cfg.botToken === "string" ? cfg.botToken.trim() : "";
  }

  async function resolveApiBase(): Promise<string> {
    const cfg = await readExtConfig();
    const base = typeof cfg.apiBase === "string" ? cfg.apiBase.trim() : "";
    return (base || DEFAULT_API_BASE).replace(/\/+$/, "");
  }

  async function discordApi<T = any>(
    token: string,
    method: string,
    path: string,
    body?: unknown,
    apiBase?: string,
  ): Promise<T> {
    const base = (apiBase || await resolveApiBase()).replace(/\/+$/, "");
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bot ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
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
    if (!res.ok) {
      const reason = typeof data?.message === "string" && data.message ? data.message : `Discord API returned ${res.status}`;
      throw new Error(reason);
    }
    return data as T;
  }

  async function verifyBot(token: string, apiBase: string): Promise<DiscordUser> {
    const me = await discordApi<DiscordUser>(token, "GET", "/users/@me", undefined, apiBase);
    const id = String(me?.id ?? "").trim();
    const username = String(me?.username ?? "").trim();
    if (!id || !username) throw new Error("Discord bot account is missing in the /users/@me response");
    return { id, username };
  }

  async function fetchGuilds(token: string, apiBase: string): Promise<DiscordGuild[]> {
    const list = await discordApi<DiscordGuild[]>(token, "GET", "/users/@me/guilds", undefined, apiBase);
    return Array.isArray(list) ? list.filter((g) => g && String(g.id ?? "").trim()) : [];
  }

  async function fetchChannels(token: string, guildId: string, apiBase: string): Promise<LinkedDiscordChannel[]> {
    const list = await discordApi<DiscordChannel[]>(token, "GET",
      `/guilds/${encodeURIComponent(guildId)}/channels`, undefined, apiBase);
    if (!Array.isArray(list)) return [];
    return list
      .filter((channel) => channel && String(channel.id ?? "").trim()
        && SENDABLE_CHANNEL_TYPES.has(Number(channel.type)))
      .map((channel) => ({
        id: String(channel.id),
        name: String(channel.name || `channel-${channel.id}`),
        type: Number(channel.type) || 0,
        position: Number(channel.position) || 0,
      }))
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  }

  function inviteUrl(id: string): string {
    return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(id)}`
      + `&permissions=${INVITE_PERMISSIONS}&scope=bot%20applications.commands`;
  }

  async function sendMessage(token: string, channelId: string, message: string, apiBase: string) {
    return discordApi<{ id?: string }>(token, "POST",
      `/channels/${encodeURIComponent(channelId)}/messages`,
      { content: message, allowed_mentions: { parse: [] } }, apiBase);
  }

  async function pollOnce(token: string, baseline: Set<string>, apiBase: string, gen: number) {
    if (pollBusy || !polling || status !== "qr_ready" || gen !== generation) return;
    pollBusy = true;
    try {
      const guilds = await fetchGuilds(token, apiBase);
      if (!polling || gen !== generation) return;
      const added = guilds.find((guild) => !baseline.has(String(guild.id)));
      if (!added) return;

      const guildId = String(added.id);
      const guildName = String(added.name ?? "");
      const channels = await fetchChannels(token, guildId, apiBase);
      if (!polling || gen !== generation) return;
      if (!channels.length) {
        error = `Bot joined ${guildName || guildId}, but no text channel was found. Create a text channel and keep this QR open.`;
        return;
      }
      const chosen = channels.find((channel) => channel.type === 0) ?? channels[0]!;

      await updateExtConfig({
        applicationId: botId,
        botUsername,
        guildId,
        guildName,
        defaultChannelId: chosen.id,
        channelId: chosen.id,
        channelName: chosen.name,
      });
      if (!polling || gen !== generation) return;
      await setSetting("discord_linked", "1");
      if (!polling || gen !== generation) {
        await setSetting("discord_linked", "0");
        return;
      }

      connectedGuildId = guildId;
      connectedGuildName = guildName;
      connectedChannelId = chosen.id;
      connectedChannelName = chosen.name;
      linkedChannels = channels;
      status = "connected";
      qrCodeData = "";
      inviteLink = "";
      error = "";
      stopPolling();

      try {
        await sendMessage(token, chosen.id, "✅ AI Office connected to Discord.", apiBase);
      } catch {
        // The link is already saved; the confirmation message is optional.
      }
    } catch (err) {
      if (gen === generation) error = err instanceof Error ? err.message : String(err);
    } finally {
      pollBusy = false;
    }
  }

  function startPolling(token: string, baseline: Set<string>, apiBase: string) {
    stopPolling();
    const gen = generation;
    polling = true;
    pollTimer = setInterval(() => { void pollOnce(token, baseline, apiBase, gen); }, 1500);
    pollTimer.unref?.();
  }

  async function startQr(token: string, apiBase: string) {
    stopPolling();
    status = "initializing";
    error = "";
    qrCodeData = "";
    inviteLink = "";
    linkedChannels = [];

    const me = await verifyBot(token, apiBase);
    botId = me.id;
    botUsername = me.username;
    const guilds = await fetchGuilds(token, apiBase);
    const baseline = new Set(guilds.map((guild) => String(guild.id)));

    inviteLink = inviteUrl(botId);
    qrCodeData = await qrcode.toDataURL(inviteLink, { margin: 1, width: 280 });
    await updateExtConfig({
      applicationId: botId,
      botUsername,
      guildId: "",
      guildName: "",
      defaultChannelId: "",
      channelId: "",
      channelName: "",
    });
    status = "qr_ready";
    startPolling(token, baseline, apiBase);
  }

  // Reconnect a previously linked Discord server/channel after a server restart.
  async function autoReconnect() {
    if (!db || !config || config.NODE_ENV === "test") return;
    try {
      const [linked] = await rows<{ value: string }>(db,
        "SELECT value FROM settings WHERE name='discord_linked'");
      if (linked?.value !== "1") return;
      const token = await resolveToken();
      if (!token) return;
      const apiBase = await resolveApiBase();
      const me = await verifyBot(token, apiBase);
      const cfg = await readExtConfig();
      const guildId = typeof cfg.guildId === "string" ? cfg.guildId.trim() : "";
      const channelId = typeof cfg.defaultChannelId === "string"
        ? cfg.defaultChannelId.trim()
        : typeof cfg.channelId === "string" ? cfg.channelId.trim() : "";
      if (!channelId) return;

      botId = me.id;
      botUsername = me.username;
      connectedGuildId = guildId;
      connectedGuildName = typeof cfg.guildName === "string" ? cfg.guildName : "";
      connectedChannelId = channelId;
      connectedChannelName = typeof cfg.channelName === "string" ? cfg.channelName : "";
      status = "connected";
      if (guildId) {
        try {
          linkedChannels = await fetchChannels(token, guildId, apiBase);
        } catch {
          linkedChannels = [];
        }
      }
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
      link: inviteLink,
      botId,
      botUsername,
      guildId: connectedGuildId,
      guildName: connectedGuildName,
      channelId: connectedChannelId,
      channelName: connectedChannelName,
      channels: linkedChannels,
      tokenSet: Boolean(token),
      error,
    });
  });

  router.post("/connect", async (req, res) => {
    const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    try {
      const apiBase = await resolveApiBase();
      if (rawToken) {
        const me = await verifyBot(rawToken, apiBase);
        await saveTokenToExtension(rawToken);
        stopPolling();
        status = "disconnected";
        qrCodeData = "";
        inviteLink = "";
        connectedGuildId = "";
        connectedGuildName = "";
        connectedChannelId = "";
        connectedChannelName = "";
        linkedChannels = [];
        botId = me.id;
        botUsername = me.username;
        await updateExtConfig({ applicationId: me.id, botUsername: me.username });
        await setSetting("discord_linked", "0");
      } else if (status === "connected" && connectedChannelId) {
        res.json({ ok: true, status });
        return;
      }

      const token = await resolveToken();
      if (!token) {
        res.status(400).json({ error: "Discord bot token is required. Create a bot in the Discord Developer Portal and paste its token." });
        return;
      }
      await startQr(token, apiBase);
      res.json({ ok: true, status, botId, botUsername, link: inviteLink, qr: qrCodeData });
    } catch (err) {
      if (status !== "connected") status = "disconnected";
      const msg = err instanceof Error ? err.message : "Failed to generate Discord QR code";
      error = msg;
      res.status(400).json({ error: msg });
    }
  });

  router.post("/restart", async (_req, res) => {
    try {
      const token = await resolveToken();
      if (!token) {
        res.status(400).json({ error: "Discord bot token is required. Create a bot in the Discord Developer Portal and paste its token." });
        return;
      }
      await startQr(token, await resolveApiBase());
      res.json({ ok: true, status, botId, botUsername, link: inviteLink, qr: qrCodeData });
    } catch (err) {
      status = "disconnected";
      error = err instanceof Error ? err.message : "Failed to refresh Discord QR code";
      res.status(400).json({ error: error });
    }
  });

  router.post("/disconnect", async (_req, res) => {
    stopPolling();
    status = "disconnected";
    qrCodeData = "";
    inviteLink = "";
    connectedGuildId = "";
    connectedGuildName = "";
    connectedChannelId = "";
    connectedChannelName = "";
    linkedChannels = [];
    error = "";
    await setSetting("discord_linked", "0");
    await updateExtConfig({
      guildId: "", guildName: "",
      defaultChannelId: "", channelId: "", channelName: "",
    });
    res.json({ ok: true, status });
  });

  router.post("/channel", async (req, res) => {
    const channelId = typeof req.body?.channelId === "string" ? req.body.channelId.trim() : "";
    const chosen = linkedChannels.find((channel) => channel.id === channelId);
    if (!chosen) {
      res.status(400).json({ error: "Choose a text channel from the linked Discord server." });
      return;
    }
    connectedChannelId = chosen.id;
    connectedChannelName = chosen.name;
    await updateExtConfig({
      defaultChannelId: chosen.id,
      channelId: chosen.id,
      channelName: chosen.name,
    });
    res.json({ ok: true, channelId: chosen.id, channelName: chosen.name });
  });

  router.post("/send", async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const rawChannel = typeof req.body?.channelId === "string"
      ? req.body.channelId.trim()
      : typeof req.body?.chatId === "string" ? req.body.chatId.trim() : "";
    if (!message) {
      res.status(400).json({ error: "message is required" });
      return;
    }
    if (message.length > 2000) {
      res.status(400).json({ error: "Discord messages are limited to 2000 characters." });
      return;
    }
    const token = await resolveToken();
    if (!token) {
      res.status(400).json({ error: "Discord bot token is not configured yet." });
      return;
    }
    const cfg = await readExtConfig();
    const channelId = rawChannel
      || connectedChannelId
      || (typeof cfg.defaultChannelId === "string" ? cfg.defaultChannelId.trim() : "")
      || (typeof cfg.channelId === "string" ? cfg.channelId.trim() : "");
    if (!channelId) {
      res.status(400).json({ error: "channelId is required. Scan the QR code first or enter a channel ID." });
      return;
    }
    if (!/^\d{5,25}$/.test(channelId)) {
      res.status(400).json({ error: "Enter a numeric Discord channel ID." });
      return;
    }
    try {
      const result = await sendMessage(token, channelId, message, await resolveApiBase());
      res.json({ ok: true, messageId: result?.id ?? null, channelId });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Failed to send Discord message" });
    }
  });

  return router;
}
