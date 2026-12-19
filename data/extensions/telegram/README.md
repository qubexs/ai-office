# Telegram Extension for AI Office

Connect AI Office agents to Telegram using a Telegram Bot.

## Features

- Sends task and approval notifications to Telegram chats, groups or channels.
- Works with the built-in `send_telegram` action kind.
- Can deliver office events such as `case.done`, `task.done`, `problem.raised`, and `approval.needed`.
- Stores the Bot Token in the extension's **Bearer token** field (SQLite) — no `.env` edit or restart required.

## Setup

1. Open Telegram and start a chat with **@BotFather**.
2. Send `/newbot`, follow the prompts and copy the Bot Token.
3. In **Settings → Extensions → Telegram → Edit**, paste the token into **Bearer token** and save.
4. Open the extension's JSON config and set:
   - `defaultChatId` — a numeric chat ID (for example `123456789`) or `@channelusername`.
   - `apiBase` — defaults to `https://api.telegram.org` (override for local Bot API servers).
   - `parseMode` — optional (`HTML` or `MarkdownV2`); leave empty for plain text.
5. Use **Test** to verify the module, or send an agent task with recipient set to the chat ID.

## Agent Action Payload

```json
{
  "kind": "send_telegram",
  "recipient": "-1001234567890",
  "subject": "Weekly report",
  "body": "Your report is ready for review."
}
```

When a recipient is omitted, the extension uses `defaultChatId` from its config.

## Telegram Bot API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `getMe` | `/bot<token>/getMe` | Verify the bot token |
| `sendMessage` | `/bot<token>/sendMessage` | Send a text message |
| `setWebhook` | `/bot<token>/setWebhook` | Receive updates via webhook |
| `deleteWebhook` | `/bot<token>/deleteWebhook` | Switch back to long polling |
| `getUpdates` | `/bot<token>/getUpdates` | Fetch new updates |

## Events

`case.done`, `task.done`, `problem.raised`, `approval.needed`

You can edit the subscribed events list in the extension editor at any time.
