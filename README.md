# AI Office

Node.js 22, TypeScript, React (TSX) and MySQL 8. A web app, a background worker and a database.

## Run with Docker
    cp .env.example .env        # set DB_PASSWORD and APP_ORIGIN; for a first trial see below
    docker compose up -d --build
    docker compose run --rm -e NEW_PASSWORD='a-long-password' web node dist/cli.js user you@company.com admin '*'

**First trial on your own computer:** set `APP_ORIGIN=http://localhost:3000`, `TRUST_PROXY=0`,
`MODEL_MODE=fake` and `ALLOW_FAKE_IN_PRODUCTION=yes`, then open http://localhost:3000.

## Run without Docker
    npm ci && npm run build
    npm run migrate
    NEW_PASSWORD='a-long-password' npm run user -- you@company.com admin '*'
    npm start          # terminal 1
    npm run worker     # terminal 2

`.env` needs `DATABASE_URL`. For development use `npm run dev:server`, `dev:worker` and `dev:web`,
with `APP_ORIGIN=http://localhost:5173`.

## Users
Roles: `admin`, `approver`, `staff`. Departments: `admin`, `finance`, `sales`, `*`.
Finance work needs a second person: whoever opened the case cannot approve it.
Running the `user` command again resets that password and signs the user out.

## Connect your systems
- **Models:** any OpenAI-compatible endpoint (LiteLLM, OmniRoute, Ollama). Finance agents use `LOCAL_*` only.
- **Mail:** creates drafts in Gmail (`gmail.compose` scope) or Outlook (`Mail.ReadWrite`). You need an OAuth
  app and a refresh token. Microsoft refresh tokens expire, so plan to renew them.
- **Everything else** (accounting, CRM, calendar, sending): a POST to `WEBHOOK_URL` with `idempotency-key` and
  `x-signature` (hex HMAC-SHA256 of the raw body). Your receiver must check both.
  `send_email` goes to the webhook; nothing sends mail directly.
- **Agents and workflows:** edit `src/office.ts`.

## Before go-live
- [ ] Put an HTTPS reverse proxy (Caddy, nginx) in front. The app listens on localhost only.
- [ ] Back up MySQL daily and test a restore.
- [ ] Test Gmail or Outlook, your webhook and your models with real accounts.
- [ ] Run a trial period in parallel with the manual process.
- [ ] Watch the Problems tab and the worker logs.

## Tests
Use an empty database: the tests delete its tables.

    TEST_DATABASE_URL=mysql://user:pass@127.0.0.1:3306/office_test npm test

## Not included
Reading your inbox, file attachments or OCR for scanned invoices, single sign-on, two-factor sign-in,
and a user management screen.
