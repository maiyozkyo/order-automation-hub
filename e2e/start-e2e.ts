// Starts the hub + mock CRM with a fresh data dir for the Playwright run.
import { rmSync } from 'node:fs';
rmSync('./data-e2e', { recursive: true, force: true });
await import('../src/dev.ts');
