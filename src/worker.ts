import type { Logger } from './logger.ts';
import type { Store } from './store.ts';
import type { Connector, Destination, Job } from './types.ts';

/** Exponential backoff: base * 2^(attempt-1), capped. attempt = number of attempts already made (>= 1). */
export function backoffDelay(attempt: number, baseMs: number, capMs: number): number {
  return Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
}

export interface WorkerOptions {
  baseMs: number;
  capMs: number;
  now?: () => number;
  onDead?: (job: Job) => void;
}

export class Worker {
  private readonly connectors = new Map<Destination, Connector>();
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private readonly now: () => number;

  private readonly store: Store;
  private readonly log: Logger;
  private readonly opts: WorkerOptions;

  constructor(store: Store, connectors: Connector[], log: Logger, opts: WorkerOptions) {
    this.store = store;
    this.log = log;
    this.opts = opts;
    for (const c of connectors) this.connectors.set(c.destination, c);
    this.now = opts.now ?? Date.now;
  }

  /** Runs every due job once. Returns how many jobs were processed. */
  async tick(): Promise<number> {
    const jobs = this.store.due(this.now());
    for (const job of jobs) await this.run(job);
    return jobs.length;
  }

  private async run(job: Job): Promise<void> {
    const connector = this.connectors.get(job.destination);
    const attempt = job.attempts + 1;
    this.store.markRunning(job.id, this.now());
    try {
      if (!connector) throw new Error(`no connector for destination "${job.destination}"`);
      const result = await connector.deliver(job.payload);
      this.store.markSucceeded(job.id, result, this.now());
      this.log.info('job succeeded', { jobId: job.id, destination: job.destination, order: job.orderName, attempt, result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const now = this.now();
      if (attempt >= job.maxAttempts) {
        this.store.markFailed(job.id, message, null, now);
        this.log.error('job moved to dead-letter queue', {
          jobId: job.id, destination: job.destination, order: job.orderName, attempt, error: message,
        });
        const dead = this.store.get(job.id);
        if (dead) this.opts.onDead?.(dead);
      } else {
        const delay = backoffDelay(attempt, this.opts.baseMs, this.opts.capMs);
        this.store.markFailed(job.id, message, now + delay, now);
        this.log.warn('job failed, will retry', {
          jobId: job.id, destination: job.destination, order: job.orderName, attempt, retryInMs: delay, error: message,
        });
      }
    }
  }

  start(pollMs: number): void {
    const recovered = this.store.recoverStuck(this.now());
    if (recovered) this.log.warn('recovered stuck jobs', { count: recovered });
    this.timer = setInterval(() => {
      if (this.busy) return;
      this.busy = true;
      this.tick()
        .catch((e) => this.log.error('worker tick crashed', { error: String(e) }))
        .finally(() => (this.busy = false));
    }, pollMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
