import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.ts';
import { AlertConnector } from './connectors/alert.ts';
import { CrmConnector } from './connectors/crm.ts';
import { SheetConnector } from './connectors/sheet.ts';
import { signBody, verifyShopifyHmac } from './hmac.ts';
import type { Logger } from './logger.ts';
import { makeSample } from './samples.ts';
import { Store } from './store.ts';
import { DESTINATIONS, type Connector, type ShopifyOrder } from './types.ts';
import { Worker } from './worker.ts';

const MAX_BODY = 1_000_000;

export interface App {
  server: Server;
  store: Store;
  worker: Worker;
  listen(): Promise<number>;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createApp(cfg: Config, log: Logger, connectorsOverride?: Connector[]): App {
  const store = new Store(cfg.dbPath);
  const alerts = new AlertConnector(cfg.alertLogPath);
  const connectors = connectorsOverride ?? [
    new SheetConnector(cfg.sheetCsvPath),
    new CrmConnector(cfg.crmUrl, cfg.crmToken),
    alerts,
  ];
  const worker = new Worker(store, connectors, log, {
    baseMs: cfg.backoffBaseMs,
    capMs: cfg.backoffCapMs,
    onDead: (job) => alerts.notifyDead(job),
  });
  const dashboardHtml = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');
  let sampleCounter = Date.now() % 100000;

  async function handleWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let raw: Buffer;
    try {
      raw = await readBody(req);
    } catch {
      return json(res, 413, { error: 'payload too large' });
    }
    const hmac = req.headers['x-shopify-hmac-sha256'];
    if (!verifyShopifyHmac(raw, Array.isArray(hmac) ? hmac[0] : hmac, cfg.shopifySecret)) {
      log.warn('webhook rejected: bad signature', { shop: req.headers['x-shopify-shop-domain'] });
      return json(res, 401, { error: 'invalid signature' });
    }
    const webhookId = req.headers['x-shopify-webhook-id'];
    if (typeof webhookId !== 'string' || !webhookId) {
      return json(res, 400, { error: 'missing X-Shopify-Webhook-Id' });
    }
    let order: ShopifyOrder;
    try {
      order = JSON.parse(raw.toString('utf8')) as ShopifyOrder;
      if (!order || typeof order.name !== 'string' || !Array.isArray(order.line_items)) throw new Error('shape');
    } catch {
      return json(res, 400, { error: 'invalid order payload' });
    }
    const topic = String(req.headers['x-shopify-topic'] ?? 'orders/create');
    const result = store.receive(webhookId, topic, order, DESTINATIONS, cfg.maxAttempts, Date.now());
    if (result.duplicate) {
      log.info('duplicate webhook ignored', { webhookId, order: order.name });
      return json(res, 200, { status: 'duplicate', webhookId });
    }
    log.info('webhook accepted', { webhookId, order: order.name, jobs: result.jobIds });
    // Respond fast (Shopify expects a 2xx within seconds); the worker does the slow part.
    json(res, 202, { status: 'queued', webhookId, jobs: result.jobIds });
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (method === 'POST' && path === '/webhooks/orders/create') return handleWebhook(req, res);
    if (method === 'GET' && path === '/health') {
      return json(res, 200, { status: 'ok', uptimeSec: Math.round(process.uptime()), jobs: store.stats() });
    }
    if (method === 'GET' && (path === '/' || path === '/dashboard')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return void res.end(dashboardHtml);
    }
    if (method === 'GET' && path === '/api/jobs') {
      const jobs = store.list(url.searchParams.get('status') ?? undefined).map(({ payload, ...j }) => ({
        ...j,
        customer: payload.customer ? `${payload.customer.first_name ?? ''} ${payload.customer.last_name ?? ''}`.trim() : 'Guest',
        total: `${payload.total_price} ${payload.currency}`,
      }));
      return json(res, 200, { stats: store.stats(), jobs, demoControls: cfg.demoControls, now: Date.now() });
    }
    const replay = path.match(/^\/api\/jobs\/(\d+)\/replay$/);
    if (method === 'POST' && replay) {
      const ok = store.replay(Number(replay[1]), Date.now());
      log.info('replay requested', { jobId: Number(replay[1]), ok });
      return json(res, ok ? 200 : 409, { replayed: ok });
    }
    if (method === 'POST' && path === '/api/replay-dead') {
      const n = store.replayAllDead(Date.now());
      log.info('replay all dead-letter jobs', { count: n });
      return json(res, 200, { replayed: n });
    }
    if (cfg.demoControls && method === 'POST' && path === '/api/demo/send-sample') {
      // Sends a signed sample order to our own webhook route, exactly as Shopify would.
      const order = makeSample(sampleCounter++, 1100 + store.stats().webhooks);
      const body = JSON.stringify(order);
      const r = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/webhooks/orders/create`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-shopify-hmac-sha256': signBody(body, cfg.shopifySecret),
          'x-shopify-webhook-id': `demo-${order.id}`,
          'x-shopify-topic': 'orders/create',
        },
        body,
      });
      return json(res, r.status, { order: order.name, status: r.status });
    }
    if (cfg.demoControls && method === 'POST' && path === '/api/demo/crm') {
      const { down } = JSON.parse((await readBody(req)).toString('utf8') || '{}') as { down?: boolean };
      try {
        const r = await fetch(`${cfg.crmUrl}/__control`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ down: Boolean(down) }),
          signal: AbortSignal.timeout(3000),
        });
        return json(res, r.status, await r.json());
      } catch {
        return json(res, 502, { error: 'mock CRM not reachable' });
      }
    }
    if (cfg.demoControls && method === 'GET' && path === '/api/demo/crm') {
      try {
        const r = await fetch(`${cfg.crmUrl}/health`, { signal: AbortSignal.timeout(1500) });
        return json(res, 200, await r.json());
      } catch {
        return json(res, 200, { ok: false, down: true, unreachable: true });
      }
    }
    json(res, 404, { error: 'not found' });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      log.error('request failed', { error: String(err) });
      if (!res.headersSent) json(res, 500, { error: 'internal error' });
    });
  });

  return {
    server,
    store,
    worker,
    listen: () =>
      new Promise((resolve) => {
        server.listen(cfg.port, () => {
          worker.start(cfg.pollMs);
          resolve((server.address() as { port: number }).port);
        });
      }),
    close: async () => {
      worker.stop();
      await new Promise<void>((r) => {
        server.close(() => r());
        server.closeAllConnections();
      });
      store.close();
    },
  };
}
