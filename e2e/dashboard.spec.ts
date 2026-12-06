import { test, expect } from '@playwright/test';

const shot = (name: string) => `docs/screenshots/${name}.png`;

test('failed job lands in the dead-letter queue and is replayed to success', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('send-sample')).toBeVisible();

  // 1. Healthy flow: three orders fan out to sheet + CRM + alert (9 jobs).
  for (let i = 0; i < 3; i++) await page.getByTestId('send-sample').click();
  await expect(page.getByTestId('stat-succeeded').locator('b')).toHaveText('9');
  await page.screenshot({ path: shot('01-dashboard-jobs') });

  // 2. CRM outage: the CRM job exhausts its retries and goes to the dead-letter queue.
  await page.getByTestId('crm-toggle').click();
  await expect(page.locator('#crmtxt')).toHaveText('Mock CRM: down');
  await page.getByTestId('send-sample').click();
  const dead = page.locator('[data-testid="job-row"][data-dest="crm"][data-status="dead"]');
  await expect(dead).toHaveCount(1, { timeout: 15_000 });
  await expect(dead.first()).toContainText('CRM responded 503');
  await expect(dead.first()).toContainText('3 / 3');
  await expect(page.getByTestId('stat-dead').locator('b')).toHaveText('1');
  await page.screenshot({ path: shot('02-dead-letter-item') });

  // 3. CRM recovers; replay the dead-letter job from the dashboard.
  await page.getByTestId('crm-toggle').click();
  await expect(page.locator('#crmtxt')).toHaveText('Mock CRM: up');
  await dead.first().getByTestId('replay').click();
  await expect(page.locator('[data-testid="job-row"][data-status="dead"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('stat-succeeded').locator('b')).toHaveText('12');
  await expect(page.getByTestId('stat-dead').locator('b')).toHaveText('0');
  await page.screenshot({ path: shot('03-after-replay') });
});
