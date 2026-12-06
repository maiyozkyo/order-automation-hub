import { loadConfig } from '../config.ts';
import { startMockCrm } from './crm-server.ts';

const cfg = loadConfig();
await startMockCrm(cfg.crmPort, cfg.crmToken);
console.log(`mock CRM listening on http://127.0.0.1:${cfg.crmPort}`);
