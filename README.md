# Order Automation Hub

> **Demo project.** Portfolio work built to show how I design reliable webhook integrations. All data is fictional (example.com addresses); every connector is a local mock. Nothing here talks to a real shop, spreadsheet, CRM or chat service.

Receives Shopify-style `orders/create` webhooks and fans each order out to a spreadsheet, a CRM and a team alert, with signature checks, de-duplication, automatic retries, a dead-letter queue and one-click replay.

![Dashboard with jobs](docs/screenshots/01-dashboard-jobs.png)

## The problem

Order webhooks look simple until production: Shopify re-delivers the same event, the CRM goes down for ten minutes, a spreadsheet API rate-limits you, and nobody notices that 40 orders never reached the CRM. A single "receive and call three APIs" handler loses data or creates duplicates.

This project shows the pattern I use instead:

- **Verify** every request (HMAC-SHA256 of the raw body, constant-time comparison).
- **Acknowledge fast, work later.** The endpoint stores the event and answers `202`; a worker does the slow part.
- **Idempotent by design.** The `X-Shopify-Webhook-Id` is stored in SQLite, so re-deliveries are answered with `200 duplicate` and nothing is queued twice. Each connector is also safe to run twice for the same order.
- **One job per destination.** A CRM outage never blocks or repeats the spreadsheet row or the alert.
- **Retry with exponential backoff** (default 2s, 4s, 8s, 16s; capped), then move to a **dead-letter queue**, raise an ops alert, and allow **replay** once the cause is fixed.
- **Visible.** Structured JSON logs, `/health`, and a dashboard with statuses, attempts, errors and a replay button.

## Architecture

```mermaid
flowchart LR
  S[Shopify<br/>orders/create] -->|POST + HMAC header| W[/webhooks/orders/create/]
  W -->|invalid signature| R401[401 rejected]
  W -->|seen webhook id| R200[200 duplicate]
  W -->|new| Q[(SQLite<br/>events + job queue)]
  W -->|202 queued| S
  Q --> K[Worker<br/>backoff retries]
  K --> C1[Sheet connector<br/>CSV mock]
  K --> C2[CRM connector<br/>HTTP mock server]
  K --> C3[Alert connector<br/>log-file mock]
  K -->|attempts exhausted| D[(Dead-letter queue)]
  D -->|ops alert| C3
  D -->|replay button / CLI| Q
  Q --> UI[Dashboard + /health]
```

| Part | File |
| --- | --- |
| Webhook endpoint, dashboard API | `src/app.ts` |
| HMAC verification | `src/hmac.ts` |
| Idempotency + durable queue (SQLite) | `src/store.ts` |
| Worker, backoff, DLQ | `src/worker.ts` |
| Order mapping (sheet row, CRM contact, alert text) | `src/mapping.ts` |
| Connectors behind one interface | `src/connectors/` |
| Mock CRM server | `src/mock/crm-server.ts` |

Requires Node 24 (uses the built-in `node:sqlite` and native TypeScript execution, so there is no build step and no native modules to compile).

## Run it

```bash
npm i
npm run dev                # hub on http://localhost:3000 + mock CRM on :4001
npm run send-samples       # in a second terminal: sends 6 signed sample orders
npm run send-samples       # again: every one is answered "duplicate"
```

Open <http://localhost:3000> for the dashboard. Output lands in `data/`: `orders-sheet.csv` (the "sheet"), `alerts.log` (the "chat alerts") and `hub.sqlite`.

Try a failure: click **Take mock CRM down**, then **Send sample order**. The CRM job retries with growing delays, lands in the dead-letter queue, and an alert is written to `data/alerts.log`. Bring the CRM back and press **Replay** (or `npm run replay -- <jobId>` / `npm run replay -- --all`).

Configuration is by environment variables (see `.env.example`; copy it to `.env`). The demo secret is a placeholder. The dashboard's demo buttons can be switched off with `DEMO_CONTROLS=0`.

| Endpoint | Purpose |
| --- | --- |
| `POST /webhooks/orders/create` | Shopify webhook receiver (`202` queued, `200` duplicate, `401` bad signature) |
| `GET /health` | Liveness + job counts |
| `GET /` | Dashboard |
| `GET /api/jobs?status=dead` | Jobs as JSON |
| `POST /api/jobs/:id/replay`, `POST /api/replay-dead` | Replay |

## Screenshots

A failed CRM job in the dead-letter queue, with the error and the Replay button:

![Dead-letter item](docs/screenshots/02-dead-letter-item.png)

After the CRM is back and the job is replayed (all green, dead-letter count 0):

![After replay](docs/screenshots/03-after-replay.png)

## Plugging in the real services

Each destination implements one small interface (`src/types.ts`):

```ts
interface Connector {
  readonly destination: 'sheet' | 'crm' | 'alert';
  deliver(order: ShopifyOrder): Promise<string>; // throw to trigger a retry
}
```

- **Shopify:** create a webhook subscription for `orders/create` pointing at your public HTTPS URL, and set `SHOPIFY_WEBHOOK_SECRET` to the app's client secret. The signature check and the `X-Shopify-Webhook-Id` de-duplication are already in place.
- **Google Sheets:** replace the body of `src/connectors/sheet.ts` with a `spreadsheets.values.append` call (service account credentials via environment variables). `orderToSheetRow()` already produces the column mapping. Keep the "skip if the order is already there" check so retries stay idempotent.
- **CRM:** set `CRM_URL` and `CRM_TOKEN`, then adapt the request in `src/connectors/crm.ts` to the CRM's upsert endpoint (HubSpot, Pipedrive and similar all support create-or-update by email). `orderToCrmContact()` holds the field mapping.
- **Slack / Telegram:** in `src/connectors/alert.ts`, `post()` is the only place that writes the message; swap it for an incoming-webhook or bot API call. Dead-letter alerts use the same path.
- **Hosting:** any Node 24 host with a persistent disk (a small VPS or container). For several instances, move the queue from SQLite to Postgres or Redis; the `Store` class is the only place to change.

## n8n alternative

Some teams prefer a visual tool. `docs/n8n-workflow.json` describes the same flow as an n8n workflow: webhook, HMAC check (Code node), duplicate skip on the webhook id, `202` response, then parallel Google Sheets / CRM HTTP / Slack branches with per-node retries, plus an Error Trigger workflow for ops alerts. It is an **alternative implementation, provided as an importable export; it was not run as part of this demo**, and the credential ids and spreadsheet id are placeholders. Differences worth knowing: n8n's built-in retry waits a fixed time between tries (not exponential), and "replay" means re-running a failed execution from n8n's execution list. The file is generated by `scripts/build-n8n.ts`.

## Tests

```bash
npm test          # unit + integration (node:test)
npm run test:e2e  # Playwright, 1 worker, dashboard flow
npm run typecheck
```

Latest run: **21 of 21 unit/integration tests passed** and **1 of 1 Playwright end-to-end test passed** (`tsc --noEmit` clean).

- HMAC: valid, wrong secret, tampered body, missing/malformed header, missing secret
- Webhook endpoint: `202` accepted, `401` rejected and nothing queued, duplicate id de-duplicated, `400` for missing id or malformed payload, worker delivery and `/health`
- Queue: backoff doubles and is capped, fan-out per destination, retry timing, dead-letter after the last attempt, replay with a fresh budget, replay-all, crash recovery
- Mapping: order to sheet row, to CRM contact, to alert text, idempotent CSV writes
- E2E: send orders, take the CRM down, see the job in the dead-letter queue, bring the CRM up, replay, see it succeed (this run produces the screenshots in `docs/screenshots/`)

## License

MIT, copyright 2026 Hoang Buu. See `LICENSE`.
