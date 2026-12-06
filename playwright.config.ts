import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:3101', viewport: { width: 1366, height: 800 } },
  webServer: {
    command: 'node --no-warnings e2e/start-e2e.ts',
    url: 'http://127.0.0.1:3101/health',
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      PORT: '3101', CRM_PORT: '4101', CRM_URL: 'http://127.0.0.1:4101', DATA_DIR: './data-e2e',
      BACKOFF_BASE_MS: '150', MAX_ATTEMPTS: '3', WORKER_POLL_MS: '100', LOG_LEVEL: 'silent',
    },
  },
});
