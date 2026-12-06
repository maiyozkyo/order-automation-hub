import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, type App } from '../src/app.ts';
import { signBody } from '../src/hmac.ts';
import { silentLogger } from '../src/logger.ts';
import type { Connector } from '../src/types.ts';
import { SECRET, order, testConfig } from './helpers.ts';

let app: App;
let base: string;
const delivered: string[] = [];
const connectors: Connector[] = (['sheet', 'crm', 'alert'] as const).map((destination) => ({
  destination,
  async deliver(o) { delivered.push(`${destination}:${o.name}`); return 'ok'; },
}));

before(async () => {
  app = createApp(testConfig(), silentLogger, connectors);
  base = `http://127.0.0.1:${await app.listen()}`;
});
after(() => app.close());

function post(body: string, headers: Record<string, string>) {
  return fetch(`${base}/webhooks/orders/create`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
}

test('valid signature is accepted and queued (202)', async () => {
  const body = JSON.stringify(order(0));
  const res = await post(body, { 'x-shopify-hmac-sha256': signBody(body, SECRET), 'x-shopify-webhook-id': 'wh-a' });
  assert.equal(res.status, 202);
  const json = (await res.json()) as { status: string; jobs: number[] };
  assert.equal(json.status, 'queued');
  assert.equal(json.jobs.length, 3);
});

test('invalid signature is rejected (401) and nothing is queued', async () => {
  const before = app.store.stats().total;
  const body = JSON.stringify(order(1));
  const res = await post(body, { 'x-shopify-hmac-sha256': signBody(body, 'wrong'), 'x-shopify-webhook-id': 'wh-bad' });
  assert.equal(res.status, 401);
  const res2 = await post(body, { 'x-shopify-webhook-id': 'wh-bad2' });
  assert.equal(res2.status, 401);
  assert.equal(app.store.stats().total, before);
});

test('the same X-Shopify-Webhook-Id is de-duplicated', async () => {
  const body = JSON.stringify(order(2));
  const h = { 'x-shopify-hmac-sha256': signBody(body, SECRET), 'x-shopify-webhook-id': 'wh-dup' };
  const first = await post(body, h);
  const second = await post(body, h);
  const third = await post(body, h);
  assert.equal(first.status, 202);
  assert.equal(second.status, 200);
  assert.equal(((await second.json()) as { status: string }).status, 'duplicate');
  assert.equal(third.status, 200);
  assert.equal(app.store.list().filter((j) => j.webhookId === 'wh-dup').length, 3);
});

test('missing webhook id and malformed payload are 400', async () => {
  const body = JSON.stringify(order(3));
  assert.equal((await post(body, { 'x-shopify-hmac-sha256': signBody(body, SECRET) })).status, 400);
  const junk = '{"hello":1}';
  assert.equal((await post(junk, { 'x-shopify-hmac-sha256': signBody(junk, SECRET), 'x-shopify-webhook-id': 'wh-junk' })).status, 400);
});

test('worker delivers queued jobs and /health reports them', async () => {
  await app.worker.tick();
  assert.ok(delivered.includes('sheet:#1001') && delivered.includes('crm:#1001') && delivered.includes('alert:#1003'));
  const health = (await (await fetch(`${base}/health`)).json()) as { status: string; jobs: { succeeded: number } };
  assert.equal(health.status, 'ok');
  assert.ok(health.jobs.succeeded >= 6);
});
