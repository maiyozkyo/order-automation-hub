export interface ShopifyAddress {
  first_name?: string;
  last_name?: string;
  city?: string;
  province?: string;
  country_code?: string;
  zip?: string;
}

export interface ShopifyLineItem {
  title: string;
  quantity: number;
  price: string;
  sku?: string;
}

/** Subset of the Shopify "orders/create" payload that this demo uses. */
export interface ShopifyOrder {
  id: number;
  name: string;
  email: string | null;
  created_at: string;
  currency: string;
  total_price: string;
  financial_status?: string;
  customer?: {
    id?: number;
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string | null;
  } | null;
  shipping_address?: ShopifyAddress | null;
  line_items: ShopifyLineItem[];
}

export type Destination = 'sheet' | 'crm' | 'alert';
export const DESTINATIONS: Destination[] = ['sheet', 'crm', 'alert'];

export type JobStatus = 'pending' | 'retrying' | 'running' | 'succeeded' | 'dead';

export interface Job {
  id: number;
  webhookId: string;
  destination: Destination;
  orderName: string;
  payload: ShopifyOrder;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  nextRunAt: number;
  lastError: string | null;
  result: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Connector {
  readonly destination: Destination;
  /** Performs the delivery. Must be idempotent for the same order (retries and replays happen). */
  deliver(order: ShopifyOrder): Promise<string>;
}
