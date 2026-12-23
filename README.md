# AI Office

Node.js 22, TypeScript, React (TSX), SQLite and background workers. A web app, one or more worker nodes and a database.

## Quick start (one click)

| Platform | Start everything | Stop |
|---|---|---|
| Windows (native) | double-click `start.bat` | close the two "AI Office" windows |
| Linux / macOS / Git Bash | `./start.sh` | `Ctrl+C` |
| Windows + Docker | double-click `start-docker.bat` | `docker compose down` |
| Linux / macOS + Docker | `./start-docker.sh` | `docker compose down` |

The native scripts install dependencies if missing, create `.env` from `.env.example` with an absolute
`DATABASE_URL`, build the app if needed, run migrations, then start the web app and a worker.
On first run, create your admin login with:

    NEW_PASSWORD=change-me npm run user -- you@company.com admin "*"

(Windows `cmd`: `set NEW_PASSWORD=change-me && npm run user -- you@company.com admin "*"`)

## Department managers
Mark an agent as **Department manager** (Hire agent, or the Team lead that comes built in for Admin). On a project page,
**Ask manager to plan** makes the manager read the project and suggest tasks, each given to an agent in that department.
Code checks every suggestion: the agent must exist in the department, be switched on and be allowed that work. Managers
only plan drafts, filing, invites, task lists and CRM updates. Sending and recipients are always added by a person.
Nothing runs until you **Accept** the suggestions; **Run all tasks** then starts every accepted task, and the normal
approval rules still apply to each result. A switched-off agent's task is skipped, not blocking.

## Run normally on Windows (no Docker)

    npm ci
    npm run build
    npm run migrate
    set NEW_PASSWORD=your-admin-password && npm run user -- you@company.com admin "*"
    npm start          # terminal 1: web app on http://127.0.0.1:3000
    npm run worker     # terminal 2: worker node

Copy `.env.example` to `.env` and set `DATABASE_URL` to an absolute SQLite path (for example
`sqlite://D:/JOHAR/hqAgent/ai-office/ai-office-node/ai_office.db`). `.env` is already loaded by `npm start`,
`npm run worker`, `npm run migrate` and `npm run user`.

Set `APP_ORIGIN=http://localhost:3000`, `TRUST_PROXY=0`, `MODEL_MODE=fake` and
`ALLOW_FAKE_IN_PRODUCTION=yes` for a first local trial. Then open http://localhost:3000.
A worker node must be running for cases and approved actions to execute.

For development run `npm run dev:server`, `npm run dev:worker` and `npm run dev:web` with
`APP_ORIGIN=http://localhost:5173`.

### Background extension service

Social and messaging extensions (WhatsApp, Telegram, Discord, Threads, X, LinkedIn, Facebook,
Instagram, TikTok) are served by a dedicated background Node process (`src/extensionService.ts`).
It prefers linking the real web app by QR code with a persistent headless Chromium profile per
extension under `.extension-sessions/<key>`, and exposes the API / bot-token / OAuth setup as the
fallback where web QR login is not possible.

`npm start` starts it automatically on `127.0.0.1:3100` (override with `EXTENSION_SERVICE_PORT` or
`EXTENSION_SERVICE_URL`, disable auto-start with `EXTENSION_SERVICE_AUTOSTART=no`). The main server
proxies `/api/whatsapp-ext`, `/api/telegram-ext`, `/api/discord-ext`, `/api/threads-ext`,
`/api/x-ext`, `/api/linkedin-ext` and `/api/web-ext` to it. To run it separately:

    npm run extensions   # terminal 3: background extension service (production build)
    npm run dev:extensions  # development with tsx watch

The service log is appended to `.extension-service.log` when auto-started.

## Run with Docker (Linux / Ubuntu server)

    cp .env.example .env        # set APP_ORIGIN, model settings and secrets
    docker compose up -d --build
    docker compose run --rm -e NEW_PASSWORD='a-long-password' web node dist/cli.js user you@company.com admin '*'

Docker Compose runs:

| Service | Work |
|---|---|
| `migrate` | Runs schema migrations once, then exits. |
| `web` | Serves the web app and API on `127.0.0.1:3000`. Put an HTTPS reverse proxy in front for production. |
| `worker-communications` | Claims cases/actions for the `communications` department (WhatsApp, Telegram, Threads and social). |
| `worker-finance` | Claims `finance` department work. |
| `worker-sales` | Claims `sales` department work. |
| `worker-admin` | Claims `admin` department work. |
| `worker-general` | Wildcard fallback: handles custom departments and covers a specialist department if its container stops. |

All containers share the `office-data` Docker volume mounted at `/data`; the database lives at
`sqlite:///data/ai-office.db`. SQLite WAL mode and `busy_timeout` let the web and worker processes share it safely.

The Runtime & nodes page shows every worker node, its heartbeat, current agent/task, processed count and the
queue/agent progress by department and location. To add another dedicated department worker, copy a worker
service in `docker-compose.yml` and change `WORKER_NAME` / `WORKER_DEPARTMENT`.

## Split worker nodes by department (or social medium) without Docker

When running without Docker, you can run multiple independent background workers alongside the web app, each configured to handle specific departments or social media tasks by setting environment variables:

    # Terminal 1: Web server
    npm start

    # Terminal 2: Communications & Social media worker
    set WORKER_NAME=comms-node && set WORKER_DEPARTMENT=communications && npm run worker

    # Terminal 3: Finance worker (sensitive local model only)
    set WORKER_NAME=finance-node && set WORKER_DEPARTMENT=finance && npm run worker

    # Terminal 4: Wildcard fallback worker for everything else
    set WORKER_NAME=general-node && set WORKER_DEPARTMENT=* && npm run worker

Each worker node maintains its own heartbeat, logs, and live state viewable on the **Runtime & nodes** page.

## Encrypting saved keys

Set `OFFICE_SECRET_KEY` (32+ random characters) in `.env` to encrypt API keys, tokens and signing secrets in the
database. New installs made with the start scripts get one automatically. For an existing install, add it and
restart everything; saved values are encrypted on start-up. All processes need the same key. Keep a copy apart from
database backups: without it the saved keys cannot be read. Backups made before you set it still hold plain text.
QR session folders (`.wwebjs_auth`, `.extension-sessions`) and `.env` are not encrypted.

Requires Node.js 22.13 or newer.

## Users and hiring agents

Roles: `admin`, `approver`, `staff`. Departments: any key created in the Building/Agents pages, or `*` for all.
Running the `user` command again resets that password and signs that user out.
Passwords need at least 8 characters. Only admins can connect, disconnect or send through the messaging and
social connections. A user with case history cannot be deleted: deactivate the account instead.
Finance work needs a second person: whoever opened the case cannot approve it.

Open **Agents -> Hire agent** to give an agent its own unique id, purpose, instructions and skills. Ready-made
roles fill everything in for you:

| Ready-made role | Default purpose and skills |
|---|---|
| Telegram media relationship | Watch Telegram channels/groups, build media contacts and send approved updates (`draft_document`, `send_telegram`, `create_task`). |
| Threads media relationship | Engage media accounts on Threads and publish approved posts (`draft_document`, `post_threads`, `create_task`). |
| Social channel publisher | Publish approved posts to any channel added in Settings (`draft_document`, `send_social`, `create_task`). |
| WhatsApp intake | Classify incoming client reports and prepare replies (`draft_document`, `send_whatsapp`). |
| Social replies | Draft safe replies for approved channels (`draft_document`, `send_whatsapp`). |
| Supplier invoices | Read an invoice exactly as written; a second person must approve (`post_entry`). |

Hire as many agents as you need, even two with the same department but different purposes and skills (for
example one Telegram agent and one Threads agent). Custom agents can use any combination of skills. Money and
delete work is always approved by a person.

## Sign-in: password, QR, SSO and OAuth

All methods use the same office account and the same 8-hour session cookie.

- **Password:** the email and password created with `npm run user`.
- **QR sign-in:** choose **QR code** on the login page. Scan it with your phone camera; the phone opens an
  approval page. If that phone is already signed in, tap **Approve sign-in**. The browser that showed the code
  signs in once, the code expires after 2 minutes and cannot be reused.
- **Google / Microsoft:** set `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` or `MS_TENANT_ID` + `MS_CLIENT_ID` +
  `MS_CLIENT_SECRET`. Add `${APP_ORIGIN}/api/auth/oauth/google/callback` (or `/microsoft/callback`) to the
  provider's allowed redirect URLs. The email must match an active office user unless SSO auto-create is on.
- **Any OpenID Connect provider** (Keycloak, Authentik, Okta, ...): set `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
  `OIDC_CLIENT_SECRET` and optionally `OIDC_LABEL`. Add `${APP_ORIGIN}/api/auth/oauth/oidc/callback`.
- `SSO_AUTO_CREATE=yes` creates a `staff` user on first SSO sign-in (`SSO_DEFAULT_DEPARTMENT`,
  `SSO_DEFAULT_FLOOR`). Keep `no` to allow only accounts you create. `OAUTH_ALLOWED_DOMAINS=company.com` limits
  which email domains may sign in.

`GET /api/auth/providers` lists the methods that are configured, so the login page only shows working options.

## Telegram and Threads

- **Telegram:** create a bot with @BotFather and set `TELEGRAM_BOT_TOKEN`. A Telegram task needs a chat id or
  `@channel` as the recipient. Approved `send_telegram` actions call the Bot API; without a token they are recorded.
- **Threads:** create a Meta app with Threads API access, then set `THREADS_ACCESS_TOKEN` and `THREADS_USER_ID`.
  Approved `post_threads` actions create and publish a text post; without credentials they are recorded.
- Incoming Telegram/Threads messages can be sent to your `WEBHOOK_URL` and opened as cases by your integration;
  the media relationship agents can then draft and send approved replies.

## More social channels (Settings)

Any platform can be added later without a code change. Open **Settings -> Social channels -> Add channel**
(admins), give the channel a key (for example `linkedin`) and a name, then point it at an endpoint that accepts a
JSON POST:

    { "text": "...", "channel": "linkedin", "subject": "..." }

If the platform needs a token, save it as the channel's bearer token. The skill is **Publish to a social channel**
(`send_social`), and the task recipient is the channel key. Presets prefill X, LinkedIn, Instagram, Facebook,
TikTok and a company blog; use the platform API directly or your own automation gateway (n8n, Make, a small
service) when the platform needs media uploads or multi-step publishing. Channel tokens stay in SQLite and are
never sent to the browser. **Test** sends one request marked `test: true`, which your endpoint should ignore.
Without an endpoint the action is recorded only, so nothing is published by accident.

## Extension modules (Settings)

Modules make the office extensible without code changes. Open **Settings -> Extensions -> Add module**
(or pick a preset such as Slack, Discord, Zapier, Make, n8n, HubSpot, Notion, Airtable, Google Sheets,
Google Calendar, Microsoft 365, Stripe, Xero, MCP tool server or a custom API). Each module is stored in
the `extensions` table and has:

- a unique **key**, name, category and description;
- an optional **POST endpoint** that receives JSON `{ test, extension, event, at, config }`;
- an optional **bearer token** (`Authorization: Bearer ...`) and **signing secret** (`x-office-secret`);
- **subscribed events** such as `case.done, task.done, problem.raised` or `*` for everything;
- free-form **JSON config** for module-specific settings;
- an on/off switch.

**Test** sends one call marked `test: true` with body `{ test: true, extension, event: "ping", at, config }`;
the endpoint should ignore it. Tokens and secrets stay in SQLite and are never sent back to the browser.
Switched-on modules subscribed to an event are available to new features through `subscribedExtensions(db, event)`
in `src/extensions.ts`, so new integrations can be added as data instead of schema or UI changes.

## AI usage, tokens and cost

Open **AI usage & cost** (admins) for calls, input/output tokens, cost and a daily chart, grouped by model,
provider host and agent, with the newest calls listed. Every model call records usage automatically; the built-in
fake model estimates tokens so the page works before live keys are added. Add your provider's price per 1 million
tokens in **Settings -> Model prices** (USD). A model without a price shows cost 0 until you add it.

## WhatsApp Cloud API

1. In Meta for Developers -> WhatsApp -> Configuration, set the callback URL to
   `https://your-office.example.com/api/webhooks/whatsapp` and the verify token to `WHATSAPP_VERIFY_TOKEN`.
2. Subscribe to the `messages` webhook field. Set `WHATSAPP_APP_SECRET` so `x-hub-signature-256` is verified.
3. To send approved replies, set `WHATSAPP_TOKEN` (access token) and `WHATSAPP_PHONE_NUMBER_ID`.

Flow: client message -> `POST /api/webhooks/whatsapp` stores the message idempotently and opens a
`whatsapp_report` case on `WHATSAPP_FLOOR` -> the worker's `whatsapp_intake` agent classifies/summarises it and
`social_reply` drafts an acknowledgment -> the reply waits in Approvals -> after approval `send_whatsapp` sends
it through the Cloud API. The WhatsApp page shows webhook configuration, live messages and agent actions.
For local testing, admins/approvers can use the Simulate incoming report form (or `POST /api/whatsapp/simulate`).

## Runtime and RBAC

- `GET /api/runtime` returns worker nodes, queues and progress scoped to the signed-in user's cases.
- `GET /api/whatsapp` returns WhatsApp status and messages/cases scoped the same way.
- Worker heartbeats and current jobs are stored in `worker_nodes`; stale nodes (no heartbeat for 25 seconds)
  show offline and a wildcard worker can take over their department's queued work.
- Nodes claim work by `WORKER_DEPARTMENT` (comma separated or `*`) and optional `WORKER_FLOOR`.

## Connect your systems

- **Models:** any OpenAI-compatible endpoint (LiteLLM, OmniRoute, Ollama). Finance agents use `LOCAL_*` only.
- **Mail:** creates drafts in Gmail (`gmail.compose` scope) or Outlook (`Mail.ReadWrite`). You need an OAuth
  app and a refresh token. Microsoft refresh tokens expire, so plan to renew them.
- **Everything else** (accounting, CRM, calendar, sending): a POST to `WEBHOOK_URL` with `idempotency-key` and
  `x-signature` (hex HMAC-SHA256 of the raw body). Your receiver must check both. `send_email` goes to the
  webhook; nothing sends mail directly. `send_whatsapp`, `send_telegram` and `post_threads` call their APIs when
  configured, otherwise they are recorded. `send_social` posts to the channel endpoint saved in Settings.
- **Social platforms:** add any platform in Settings without code changes. Tokens are stored in SQLite and only
  shown as a masked hint to admins.
- **AI usage:** every model call writes its tokens and cost to `ai_usage`; prices are editable in Settings.
- **Agents, purposes and skills:** hire agents in the Agents page (or edit `src/office.ts` for new built-in roles
  and workflows).

## Before go-live

- [ ] Put an HTTPS reverse proxy (Caddy, nginx) in front. The app listens on localhost only.
- [ ] Back up the SQLite database file (and its `-wal`/`-shm` files) daily and test a restore.
- [ ] Set strong `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN` and keep `.env` private.
- [ ] Set up at least one sign-in method besides passwords: QR needs no setup; SSO needs provider credentials
      and the exact callback URL. Test it before go-live.
- [ ] Test Telegram, Threads, WhatsApp, mail, webhook, social channels and models with real accounts.
- [ ] Add model prices in Settings so AI usage shows real cost, and check the tokens/cost page weekly.
- [ ] Run a trial period in parallel with the manual process.
- [ ] Watch the Problems, Runtime & nodes and WhatsApp pages and the worker logs.

## Tests

Use an empty SQLite database: the tests delete its tables.

    TEST_DATABASE_URL=sqlite:///path/to/empty-test.db npm test

## Not included

Reading your inbox, file attachments or OCR for scanned invoices, two-factor sign-in,
platform-specific publishing for every social network, and a user management screen.
