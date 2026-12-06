import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SHEET_HEADER, orderToSheetRow } from '../mapping.ts';
import type { Connector, ShopifyOrder } from '../types.ts';

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

/**
 * Mock "Google Sheets" adapter: appends a row to a local CSV.
 * Idempotent: an order already in the file is not appended twice (safe for retries and replays).
 * To go live, replace deliver() with a spreadsheets.values.append call (see README).
 */
export class SheetConnector implements Connector {
  readonly destination = 'sheet' as const;
  private readonly csvPath: string;
  constructor(csvPath: string) {
    this.csvPath = csvPath;
  }

  async deliver(order: ShopifyOrder): Promise<string> {
    mkdirSync(dirname(this.csvPath), { recursive: true });
    if (!existsSync(this.csvPath)) writeFileSync(this.csvPath, SHEET_HEADER.join(',') + '\n');
    const row = orderToSheetRow(order);
    const existing = readFileSync(this.csvPath, 'utf8').split('\n');
    if (existing.some((line) => line.startsWith(csvCell(row.order) + ','))) {
      return `row for ${row.order} already present`;
    }
    appendFileSync(this.csvPath, SHEET_HEADER.map((h) => csvCell(row[h])).join(',') + '\n');
    return `appended row ${row.order}`;
  }
}
