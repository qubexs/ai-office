# Discord Extension for AI Office

Connect AI Office agents to Discord using a Discord Bot.

## Features

- Links a Discord server through QR code authorization.
- Sends task and approval notifications to a Discord text channel.
- Works with the built-in `send_discord` action kind.
- Can deliver office events such as `case.done`, `task.done`, `problem.raised`, and `approval.needed`.
- Stores the Bot Token in the extension's **Bearer token** field (SQLite) — no `.env` edit or restart required.

## Setup (QR login)

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create a **New Application**.
2. Open **Bot**, click **Reset Token**, and copy the token.
3. In **Settings → Extensions → Discord QR login**, paste the token and press **Save token & generate QR**.
4. Scan the QR code with your phone camera (or open the Discord authorization link), choose your server, and authorize the bot.
5. The extension automatically detects the server, picks its first text channel as the default, and marks the session **Connected**.
6. Use the **Default channel** selector to change the target channel, or send a test message from the extension card.

The bot asks for **View Channels**, **Send Messages**, and **Embed Links** permissions.

## Link an existing server

If the bot was already added to a server earlier, use **Unlink Discord**, then remove and re-add the bot with the authorization link, or set `guildId` and `defaultChannelId` in the extension JSON config manually.

## Agent Action Payload

```json
{
  "kind": "send_discord",
  "recipient": "123456789012345678",
  "subject": "Weekly report",
  "body": "Your report is ready for review."
}
```

The recipient is a numeric Discord channel ID. When omitted, the extension uses `defaultChannelId` from its config.

## Discord Bot API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET /users/@me` | `/users/@me` | Verify the bot token and get the bot user |
| `GET /users/@me/guilds` | `/users/@me/guilds` | Detect the server the bot was added to |
| `GET /guilds/{guild.id}/channels` | `/guilds/{guild.id}/channels` | Find text channels in the server |
| `POST /channels/{channel.id}/messages` | `/channels/{channel.id}/messages` | Send a message to a channel |

Base URL: `https://discord.com/api/v10` · Authorization header: `Bot <token>`.

## Events

`case.done`, `task.done`, `problem.raised`, `approval.needed`

You can edit the subscribed events list in the extension editor at any time.
