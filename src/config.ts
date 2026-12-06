import { join, resolve } from 'node:path';

export interface Config {
  port: number;
  shopifySecret: string;
  dataDir: string;
  dbPath: string;
  sheetCsvPath: string;
  alertLogPath: string;
  crmUrl: string;
  crmToken: string;
  crmPort: number;
  maxAttempts: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  pollMs: number;
  /** Demo-only dashboard buttons (send sample order, toggle mock CRM). Disable in production. */
  demoControls: boolean;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  overrides: Partial<Config> = {},
): Config {
  const dataDir = resolve(env.DATA_DIR ?? './data');
  const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' ? Number(v) : d);
  const cfg: Config = {
    port: num(env.PORT, 3000),
    shopifySecret: env.SHOPIFY_WEBHOOK_SECRET ?? 'demo-shared-secret-change-me',
    dataDir,
    dbPath: join(dataDir, 'hub.sqlite'),
    sheetCsvPath: join(dataDir, 'orders-sheet.csv'),
    alertLogPath: join(dataDir, 'alerts.log'),
    crmUrl: env.CRM_URL ?? 'http://127.0.0.1:4001',
    crmToken: env.CRM_TOKEN ?? 'demo-crm-token',
    crmPort: num(env.CRM_PORT, 4001),
    maxAttempts: num(env.MAX_ATTEMPTS, 5),
    backoffBaseMs: num(env.BACKOFF_BASE_MS, 2000),
    backoffCapMs: num(env.BACKOFF_CAP_MS, 60000),
    pollMs: num(env.WORKER_POLL_MS, 250),
    demoControls: env.DEMO_CONTROLS !== '0',
  };
  return { ...cfg, ...overrides };
}
