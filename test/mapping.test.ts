import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SHEET_HEADER, orderToAlertText, orderToCrmContact, orderToSheetRow } from '../src/mapping.ts';
import { SheetConnector } from '../src/connectors/sheet.ts';
import { order } from './helpers.ts';

test('order -> sheet row', () => {
  const row = orderToSheetRow(order(1));
  assert.equal(row.order, '#1002');
  assert.equal(row.customer, 'Liam Walker');
  assert.equal(row.email, 'liam.walker@example.com');
  assert.equal(row.country, 'US');
  assert.equal(row.currency, 'USD');
  assert.match(row.items, /^\d x .+; \d x /);
  assert.equal(Number(row.item_count), order(1).line_items.reduce((n, l) => n + l.quantity, 0));
  assert.deepEqual(Object.keys(row), [...SHEET_HEADER]);
});

test('order -> CRM contact (email lower-cased, tag, last order)', () => {
  const o = { ...order(2), customer: { ...order(2).customer!, email: 'Sofia.Rossi@Example.com' } };
  const c = orderToCrmContact(o)!;
  assert.equal(c.email, 'sofia.rossi@example.com');
  assert.equal(c.first_name, 'Sofia');
  assert.deepEqual(c.tags, ['shopify-customer']);
  assert.equal(c.last_order.name, '#1003');
});

test('guest order without email has no CRM contact', () => {
  assert.equal(orderToCrmContact({ ...order(0), email: null, customer: null }), null);
});

test('alert text summarises the order', () => {
  assert.match(orderToAlertText(order(3)), /^New order #1004: .* USD, \d item\(s\), Noah Becker -> DE$/);
});

test('sheet connector writes CSV and is idempotent per order', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sheet-')), 'out.csv');
  const c = new SheetConnector(path);
  await c.deliver(order(0));
  await c.deliver(order(1));
  const again = await c.deliver(order(0));
  assert.match(again, /already present/);
  const lines = readFileSync(path, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], SHEET_HEADER.join(','));
  assert.match(lines[1]!, /^#1001,/);
  assert.ok(lines[1]!.includes('"1 x Linen Overshirt') || lines[1]!.includes('Linen Overshirt'));
});
