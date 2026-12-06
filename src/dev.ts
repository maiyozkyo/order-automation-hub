// Dev entry: starts the mock CRM and the hub in one process.
import { startMockCrm } from './mock/crm-server.ts';
import { loadConfig } from './config.ts';
import { createLogger } from './logger.ts';
import { createApp } from './app.ts';

const cfg = loadConfig();
const log = createLogger();
const crm = await startMockCrm(cfg.crmPort, cfg.crmToken);
log.info('mock CRM started', { url: `http://127.0.0.1:${cfg.crmPort}` });
const app = createApp(cfg, log);
const port = await app.listen();
log.info('dashboard ready', { url: `http://localhost:${port}/` });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    Promise.all([app.close(), crm.close()]).finally(() => process.exit(0));
  });
}
