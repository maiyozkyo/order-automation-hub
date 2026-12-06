import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signBody, verifyShopifyHmac } from '../src/hmac.ts';

const body = JSON.stringify({ id: 1, name: '#1001' });

test('accepts a correctly signed body', () => {
  assert.equal(verifyShopifyHmac(body, signBody(body, 'fake-secret'), 'fake-secret'), true);
});

test('rejects a wrong secret', () => {
  assert.equal(verifyShopifyHmac(body, signBody(body, 'other-secret'), 'fake-secret'), false);
});

test('rejects a tampered body', () => {
  const sig = signBody(body, 'fake-secret');
  assert.equal(verifyShopifyHmac(body.replace('1001', '9999'), sig, 'fake-secret'), false);
});

test('rejects missing, empty and malformed headers', () => {
  assert.equal(verifyShopifyHmac(body, undefined, 'fake-secret'), false);
  assert.equal(verifyShopifyHmac(body, '', 'fake-secret'), false);
  assert.equal(verifyShopifyHmac(body, 'not-base64!!', 'fake-secret'), false);
  assert.equal(verifyShopifyHmac(body, 'AAAA', 'fake-secret'), false);
});

test('rejects when no secret is configured', () => {
  assert.equal(verifyShopifyHmac(body, signBody(body, ''), ''), false);
});
