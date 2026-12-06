import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ShopifyOrder } from './types.ts';

export function loadFixtures(): ShopifyOrder[] {
  const path = fileURLToPath(new URL('../fixtures/orders.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as ShopifyOrder[];
}

/** A fresh, unique sample order (new id/number) built from the fixtures. Fictional data only. */
export function makeSample(counter: number, orderNumber: number): ShopifyOrder {
  const fixtures = loadFixtures();
  const base = fixtures[counter % fixtures.length]!;
  return {
    ...base,
    id: 5002000000 + counter,
    name: `#${orderNumber}`,
    created_at: new Date().toISOString(),
  };
}
