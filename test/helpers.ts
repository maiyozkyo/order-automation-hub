import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type Config } from '../src/config.ts';
import { loadFixtures } from '../src/samples.ts';
import type { ShopifyOrder } from '../src/types.ts';

export const SECRET = 'test-fake-secret';

export function testConfig(overrides: Partial<Config> = {}): Config {
  const dir = mkdtempSync(join(tmpdir(), 'hub-test-'));
  return loadConfig({ DATA_DIR: dir, SHOPIFY_WEBHOOK_SECRET: SECRET }, { port: 0, backoffBaseMs: 1000, backoffCapMs: 60000, maxAttempts: 3, ...overrides });
}

export function order(i = 0): ShopifyOrder {
  return loadFixtures()[i]!;
}
