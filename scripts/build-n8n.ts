// Generates docs/n8n-workflow.json (the n8n equivalent of the hub). Run: node scripts/build-n8n.ts
import { writeFileSync } from 'node:fs';

const retry = { retryOnFail: true, maxTries: 5, waitBetweenTries: 5000 };
const pos = (col: number, row = 0): [number, number] => [240 * col, 200 * row];

const nodes = [
  { id: 'n1', name: 'Shopify orders/create', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: pos(0, 1),
    webhookId: 'orders-create-demo',
    parameters: { httpMethod: 'POST', path: 'shopify/orders-create', responseMode: 'responseNode', options: { rawBody: true } } },
  { id: 'n2', name: 'Verify HMAC', type: 'n8n-nodes-base.code', typeVersion: 2, position: pos(1, 1),
    notes: 'Needs NODE_FUNCTION_ALLOW_BUILTIN=crypto. Compares X-Shopify-Hmac-Sha256 with HMAC-SHA256(rawBody, secret).',
    parameters: { jsCode:
`const crypto = require('crypto');
const item = $input.first();
const secret = $env.SHOPIFY_WEBHOOK_SECRET;
const raw = Buffer.from(item.binary.data.data, 'base64');
const expected = crypto.createHmac('sha256', secret).update(raw).digest();
const got = Buffer.from(item.json.headers['x-shopify-hmac-sha256'] || '', 'base64');
const valid = got.length === expected.length && crypto.timingSafeEqual(got, expected);
return [{ json: { valid, webhookId: item.json.headers['x-shopify-webhook-id'], order: item.json.body } }];` } },
  { id: 'n3', name: 'Signature valid?', type: 'n8n-nodes-base.if', typeVersion: 2, position: pos(2, 1),
    parameters: { conditions: { combinator: 'and', options: { version: 2, caseSensitive: true, typeValidation: 'strict' },
      conditions: [{ id: 'c1', leftValue: '={{ $json.valid }}', rightValue: true, operator: { type: 'boolean', operation: 'true' } }] } } },
  { id: 'n4', name: 'Reject 401', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: pos(3, 2),
    parameters: { respondWith: 'json', responseBody: '={{ { error: "invalid signature" } }}', options: { responseCode: 401 } } },
  { id: 'n5', name: 'Skip duplicates (X-Shopify-Webhook-Id)', type: 'n8n-nodes-base.removeDuplicates', typeVersion: 2, position: pos(3, 1),
    notes: 'Idempotency: remembers webhook ids across executions, so a Shopify re-delivery is dropped.',
    parameters: { operation: 'removeItemsSeenInPreviousExecutions', logic: 'removeItemsWithAlreadySeenKeyValues', dedupeValue: '={{ $json.webhookId }}', options: { historySize: 10000 } } },
  { id: 'n6', name: 'Respond 202', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: pos(4, 1),
    parameters: { respondWith: 'json', responseBody: '={{ { status: "queued", webhookId: $json.webhookId } }}', options: { responseCode: 202 } } },
  { id: 'n7', name: 'Map to sheet row', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: pos(5, 0),
    parameters: { assignments: { assignments: [
      { id: 'a1', name: 'order', value: '={{ $json.order.name }}', type: 'string' },
      { id: 'a2', name: 'created_at', value: '={{ $json.order.created_at }}', type: 'string' },
      { id: 'a3', name: 'customer', value: '={{ ($json.order.customer?.first_name || "") + " " + ($json.order.customer?.last_name || "") }}', type: 'string' },
      { id: 'a4', name: 'email', value: '={{ ($json.order.customer?.email || $json.order.email || "").toLowerCase() }}', type: 'string' },
      { id: 'a5', name: 'items', value: '={{ $json.order.line_items.map(l => l.quantity + " x " + l.title).join("; ") }}', type: 'string' },
      { id: 'a6', name: 'total', value: '={{ $json.order.total_price }}', type: 'string' },
      { id: 'a7', name: 'currency', value: '={{ $json.order.currency }}', type: 'string' } ] }, options: {} } },
  { id: 'n8', name: 'Google Sheets: append row', type: 'n8n-nodes-base.googleSheets', typeVersion: 4.5, position: pos(6, 0), ...retry,
    credentials: { googleSheetsOAuth2Api: { id: 'REPLACE_ME', name: 'Google Sheets account' } },
    parameters: { operation: 'appendOrUpdate', documentId: { __rl: true, mode: 'id', value: 'YOUR_SPREADSHEET_ID' },
      sheetName: { __rl: true, mode: 'name', value: 'Orders' }, columns: { mappingMode: 'autoMapInputData', matchingColumns: ['order'], value: {} } } },
  { id: 'n9', name: 'Map to CRM contact', type: 'n8n-nodes-base.set', typeVersion: 3.4, position: pos(5, 1),
    parameters: { assignments: { assignments: [
      { id: 'b1', name: 'email', value: '={{ ($json.order.customer?.email || $json.order.email || "").toLowerCase() }}', type: 'string' },
      { id: 'b2', name: 'first_name', value: '={{ $json.order.customer?.first_name }}', type: 'string' },
      { id: 'b3', name: 'last_name', value: '={{ $json.order.customer?.last_name }}', type: 'string' },
      { id: 'b4', name: 'tags', value: '={{ ["shopify-customer"] }}', type: 'array' },
      { id: 'b5', name: 'last_order', value: '={{ { id: String($json.order.id), name: $json.order.name, total: $json.order.total_price, currency: $json.order.currency } }}', type: 'object' } ] }, options: {} } },
  { id: 'n10', name: 'CRM: upsert contact', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos(6, 1), ...retry,
    credentials: { httpHeaderAuth: { id: 'REPLACE_ME', name: 'CRM API token' } },
    parameters: { method: 'POST', url: 'https://crm.example.com/contacts/upsert', authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
      sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}', options: { timeout: 5000 } } },
  { id: 'n11', name: 'Slack: new order', type: 'n8n-nodes-base.slack', typeVersion: 2.3, position: pos(5, 2), ...retry,
    credentials: { slackApi: { id: 'REPLACE_ME', name: 'Slack account' } },
    parameters: { select: 'channel', channelId: { __rl: true, mode: 'name', value: '#orders' },
      text: '={{ "New order " + $json.order.name + ": " + $json.order.total_price + " " + $json.order.currency + ", " + $json.order.line_items.length + " line(s)" }}', otherOptions: {} } },
  { id: 'n12', name: 'Error Trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: pos(0, 4),
    notes: 'Part of the "dead-letter" idea: set this workflow as the Error Workflow of the main one (Settings > Error workflow). Failed executions stay in the execution list and can be retried from there.',
    parameters: {} },
  { id: 'n13', name: 'Slack: ops alert', type: 'n8n-nodes-base.slack', typeVersion: 2.3, position: pos(1, 4),
    credentials: { slackApi: { id: 'REPLACE_ME', name: 'Slack account' } },
    parameters: { select: 'channel', channelId: { __rl: true, mode: 'name', value: '#ops-alerts' },
      text: '={{ "FAILED after retries: " + $json.workflow.name + " / node " + $json.execution.lastNodeExecuted + ": " + $json.execution.error.message }}', otherOptions: {} } },
];

const link = (node: string) => [{ node, type: 'main', index: 0 }];
const connections = {
  'Shopify orders/create': { main: [link('Verify HMAC')] },
  'Verify HMAC': { main: [link('Signature valid?')] },
  'Signature valid?': { main: [link('Skip duplicates (X-Shopify-Webhook-Id)'), link('Reject 401')] },
  'Skip duplicates (X-Shopify-Webhook-Id)': { main: [[
    { node: 'Respond 202', type: 'main', index: 0 }, { node: 'Map to sheet row', type: 'main', index: 0 },
    { node: 'Map to CRM contact', type: 'main', index: 0 }, { node: 'Slack: new order', type: 'main', index: 0 } ]] },
  'Map to sheet row': { main: [link('Google Sheets: append row')] },
  'Map to CRM contact': { main: [link('CRM: upsert contact')] },
  'Error Trigger': { main: [link('Slack: ops alert')] },
};

const wf = {
  name: 'Order-to-everything (n8n alternative to Order Automation Hub)',
  nodes,
  connections,
  active: false,
  settings: { executionOrder: 'v1', saveDataErrorExecution: 'all', saveDataSuccessExecution: 'none' },
  pinData: {},
  meta: { description: 'Demo project. Alternative implementation of the same flow for teams that prefer n8n. Exported structure only; not executed in this repository.' },
  tags: [],
};
writeFileSync('docs/n8n-workflow.json', JSON.stringify(wf, null, 2) + '\n');
console.log('wrote docs/n8n-workflow.json');
