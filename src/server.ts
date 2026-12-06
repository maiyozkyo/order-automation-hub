import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createLogger } from './logger.ts';

const cfg = loadConfig();
const log = createLogger();
const app = createApp(cfg, log);
const port = await app.listen();
log.info('order automation hub listening', { port, dashboard: `http://localhost:${port}/`, dataDir: cfg.dataDir });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    app.close().finally(() => process.exit(0));
  });
}
