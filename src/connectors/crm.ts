import { orderToCrmContact } from '../mapping.ts';
import type { Connector, ShopifyOrder } from '../types.ts';

/**
 * CRM contact upsert over HTTP. Talks to the mock CRM in this repo by default;
 * point CRM_URL / CRM_TOKEN at a real CRM later (see README).
 * Any non-2xx response or network error throws, which triggers the retry policy.
 */
export class CrmConnector implements Connector {
  readonly destination = 'crm' as const;
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  constructor(baseUrl: string, token: string, timeoutMs = 5000) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.timeoutMs = timeoutMs;
  }

  async deliver(order: ShopifyOrder): Promise<string> {
    const contact = orderToCrmContact(order);
    if (!contact) return 'skipped: order has no email';
    const res = await fetch(`${this.baseUrl}/contacts/upsert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
      body: JSON.stringify(contact),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`CRM responded ${res.status} ${res.statusText}`.trim());
    const body = (await res.json()) as { action: string; id: string };
    return `${body.action} contact ${body.id}`;
  }
}
