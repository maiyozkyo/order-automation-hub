// Sends the fixture orders to the running hub as signed Shopify-style webhooks.
// Usage: npm run send-samples [-- --repeat]   (--repeat re-sends the same webhook ids to show de-duplication)
import { signBody } from '../src/hmac.ts';
import { loadFixtures } from '../src/samples.ts';

const base = process.env.HUB_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const secret = process.env.SHOPIFY_WEBHOOK_SECRET ?? 'demo-shared-secret-change-me';
const repeat = process.argv.includes('--repeat');

for (const order of loadFixtures()) {
  const body = JSON.stringify(order);
  const res = await fetch(`${base}/webhooks/orders/create`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-shopify-hmac-sha256': signBody(body, secret),
      'x-shopify-webhook-id': `sample-${order.id}`,
      'x-shopify-topic': 'orders/create',
      'x-shopify-shop-domain': 'demo-shop.example.com',
    },
    body,
  });
  console.log(`${order.name}  ->  ${res.status}  ${await res.text()}`);
}
if (repeat) console.log('(re-run this command to see the duplicates answered with status "duplicate")');
