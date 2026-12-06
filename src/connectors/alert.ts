import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { orderToAlertText } from '../mapping.ts';
import type { Connector, Job, ShopifyOrder } from '../types.ts';

/**
 * Mock Slack/Telegram-style alert: appends a line to a local log file.
 * Swap the body of post() for an incoming-webhook or Bot API call to go live (see README).
 */
export class AlertConnector implements Connector {
  readonly destination = 'alert' as const;
  private readonly logPath: string;
  constructor(logPath: string) {
    this.logPath = logPath;
  }

  private post(channel: string, text: string): void {
    mkdirSync(dirname(this.logPath), { recursive: true });
    appendFileSync(this.logPath, `${new Date().toISOString()} [${channel}] ${text}\n`);
  }

  async deliver(order: ShopifyOrder): Promise<string> {
    this.post('#orders', orderToAlertText(order));
    return 'alert posted to #orders';
  }

  /** Operational alert when a job lands in the dead-letter queue. */
  notifyDead(job: Job): void {
    this.post(
      '#ops-alerts',
      `DEAD-LETTER: job #${job.id} (${job.destination}) for order ${job.orderName} failed ${job.attempts}x: ${job.lastError}`,
    );
  }
}
