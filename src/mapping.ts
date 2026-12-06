import type { ShopifyOrder } from './types.ts';

export const SHEET_HEADER = [
  'order',
  'created_at',
  'customer',
  'email',
  'items',
  'item_count',
  'total',
  'currency',
  'country',
  'payment_status',
] as const;

export type SheetRow = Record<(typeof SHEET_HEADER)[number], string>;

export function customerName(order: ShopifyOrder): string {
  const c = order.customer;
  const name = [c?.first_name, c?.last_name].filter(Boolean).join(' ').trim();
  return name || 'Guest';
}

export function customerEmail(order: ShopifyOrder): string | null {
  return (order.customer?.email ?? order.email ?? null)?.toLowerCase() ?? null;
}

/** Order -> one spreadsheet row (what a Google Sheets "append row" would receive). */
export function orderToSheetRow(order: ShopifyOrder): SheetRow {
  const itemCount = order.line_items.reduce((n, li) => n + li.quantity, 0);
  return {
    order: order.name,
    created_at: order.created_at,
    customer: customerName(order),
    email: customerEmail(order) ?? '',
    items: order.line_items.map((li) => `${li.quantity} x ${li.title}`).join('; '),
    item_count: String(itemCount),
    total: order.total_price,
    currency: order.currency,
    country: order.shipping_address?.country_code ?? '',
    payment_status: order.financial_status ?? 'unknown',
  };
}

export interface CrmContact {
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  tags: string[];
  last_order: { id: string; name: string; total: string; currency: string; created_at: string };
}

/** Order -> CRM contact upsert payload (keyed by email). Returns null for orders without an email. */
export function orderToCrmContact(order: ShopifyOrder): CrmContact | null {
  const email = customerEmail(order);
  if (!email) return null;
  const c = order.customer;
  return {
    email,
    first_name: c?.first_name ?? '',
    last_name: c?.last_name ?? '',
    phone: c?.phone ?? null,
    tags: ['shopify-customer'],
    last_order: {
      id: String(order.id),
      name: order.name,
      total: order.total_price,
      currency: order.currency,
      created_at: order.created_at,
    },
  };
}

/** Short chat-style alert text (Slack / Telegram style). */
export function orderToAlertText(order: ShopifyOrder): string {
  const items = order.line_items.reduce((n, li) => n + li.quantity, 0);
  const where = order.shipping_address?.country_code ? ` -> ${order.shipping_address.country_code}` : '';
  return `New order ${order.name}: ${order.total_price} ${order.currency}, ${items} item(s), ${customerName(order)}${where}`;
}
