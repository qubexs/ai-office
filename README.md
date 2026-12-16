# AI Office

Node.js 22, TypeScript, React (TSX), SQLite and background workers. A web app, one or more worker nodes and a database.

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

## Run with Docker (Linux / Ubuntu server)

    cp .env.example .env        # set APP_ORIGIN, model settings and secrets
    docker compose up -d --build
    docker compose run --rm -e NEW_PASSWORD='a-long-password' web node dist/cli.js user you@company.com admin '*'

Docker Compose runs:

| Service | Work |
|---|---|
| `migrate` | Runs schema migrations once, then exits. |
| `web` | Serves the web app and API on `127.0.0.1:3000`. Put an HTTPS reverse proxy in front for production. |
| `worker-communications` | Claims cases/actions for the `communications` department (WhatsApp, social). |
| `worker-finance` | Claims `finance` department work. |
| `worker-sales` | Claims `sales` department work. |
| `worker-admin` | Claims `admin` department work. |
| `worker-general` | Wildcard fallback: handles custom departments and covers a specialist department if its container stops. |

All containers share the `office-data` Docker volume mounted at `/data`; the database lives at
`sqlite:///data/ai-office.db`. SQLite WAL mode and `busy_timeout` let the web and worker processes share it safely.

The Runtime & nodes page shows every worker node, its heartbeat, current agent/task, processed count and the
queue/agent progress by department and location. To add another dedicated department worker, copy a worker
service in `docker-compose.yml` and change `WORKER_NAME` / `WORKER_DEPARTMENT`.

## Users

Roles: `admin`, `approver`, `staff`. Departments: any key created in the Building/Agents pages, or `*` for all.
Running the `user` command again resets that password and signs that user out.
Finance work needs a second person: whoever opened the case cannot approve it.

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
  webhook; nothing sends mail directly. `send_whatsapp` goes to WhatsApp Cloud API when configured, otherwise
  it is recorded.
- **Agents and workflows:** edit `src/office.ts`, or manage departments/agents in the Building and Agents pages.

## Before go-live

- [ ] Put an HTTPS reverse proxy (Caddy, nginx) in front. The app listens on localhost only.
- [ ] Back up the SQLite database file (and its `-wal`/`-shm` files) daily and test a restore.
- [ ] Set strong `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_TOKEN` and keep `.env` private.
- [ ] Test WhatsApp, mail, webhook and models with real accounts.
- [ ] Run a trial period in parallel with the manual process.
- [ ] Watch the Problems, Runtime & nodes and WhatsApp pages and the worker logs.

## Tests

Use an empty SQLite database: the tests delete its tables.

    TEST_DATABASE_URL=sqlite:///path/to/empty-test.db npm test

## Not included

Reading your inbox, file attachments or OCR for scanned invoices, single sign-on, two-factor sign-in,
and a user management screen.
