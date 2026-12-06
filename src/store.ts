import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Destination, Job, JobStatus, ShopifyOrder } from './types.ts';

interface JobRow {
  id: number;
  webhook_id: string;
  destination: string;
  order_name: string;
  payload: string;
  status: string;
  attempts: number;
  max_attempts: number;
  next_run_at: number;
  last_error: string | null;
  result: string | null;
  created_at: number;
  updated_at: number;
}

function toJob(r: JobRow): Job {
  return {
    id: r.id,
    webhookId: r.webhook_id,
    destination: r.destination as Destination,
    orderName: r.order_name,
    payload: JSON.parse(r.payload) as ShopifyOrder,
    status: r.status as JobStatus,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    nextRunAt: r.next_run_at,
    lastError: r.last_error,
    result: r.result,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface ReceiveResult {
  duplicate: boolean;
  jobIds: number[];
}

/** SQLite-backed idempotency store + durable job queue. */
export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS webhook_events (
        webhook_id TEXT PRIMARY KEY,
        topic TEXT NOT NULL,
        received_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        webhook_id TEXT NOT NULL,
        destination TEXT NOT NULL,
        order_name TEXT NOT NULL,
        payload TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL,
        next_run_at INTEGER NOT NULL,
        last_error TEXT,
        result TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (webhook_id, destination)
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs (status, next_run_at);
    `);
  }

  /**
   * Atomically records the webhook id and enqueues one job per destination.
   * A webhook id seen before is a duplicate: nothing is enqueued.
   */
  receive(
    webhookId: string,
    topic: string,
    order: ShopifyOrder,
    destinations: Destination[],
    maxAttempts: number,
    now: number,
  ): ReceiveResult {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ins = this.db
        .prepare('INSERT OR IGNORE INTO webhook_events (webhook_id, topic, received_at) VALUES (?, ?, ?)')
        .run(webhookId, topic, now);
      if (Number(ins.changes) === 0) {
        this.db.exec('COMMIT');
        return { duplicate: true, jobIds: [] };
      }
      const jobIds: number[] = [];
      const stmt = this.db.prepare(
        `INSERT INTO jobs (webhook_id, destination, order_name, payload, status, attempts, max_attempts,
                           next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)`,
      );
      for (const d of destinations) {
        const r = stmt.run(webhookId, d, order.name, JSON.stringify(order), maxAttempts, now, now, now);
        jobIds.push(Number(r.lastInsertRowid));
      }
      this.db.exec('COMMIT');
      return { duplicate: false, jobIds };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Jobs that are due to run now. */
  due(now: number, limit = 20): Job[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs WHERE status IN ('pending','retrying') AND next_run_at <= ?
         ORDER BY next_run_at, id LIMIT ?`,
      )
      .all(now, limit) as unknown as JobRow[];
    return rows.map(toJob);
  }

  markRunning(id: number, now: number): void {
    this.db.prepare(`UPDATE jobs SET status='running', updated_at=? WHERE id=?`).run(now, id);
  }

  markSucceeded(id: number, result: string, now: number): void {
    this.db
      .prepare(
        `UPDATE jobs SET status='succeeded', attempts=attempts+1, result=?, last_error=NULL, updated_at=? WHERE id=?`,
      )
      .run(result, now, id);
  }

  /** Records a failed attempt. nextRunAt = null moves the job to the dead-letter queue. */
  markFailed(id: number, error: string, nextRunAt: number | null, now: number): void {
    if (nextRunAt === null) {
      this.db
        .prepare(`UPDATE jobs SET status='dead', attempts=attempts+1, last_error=?, updated_at=? WHERE id=?`)
        .run(error, now, id);
    } else {
      this.db
        .prepare(
          `UPDATE jobs SET status='retrying', attempts=attempts+1, last_error=?, next_run_at=?, updated_at=? WHERE id=?`,
        )
        .run(error, nextRunAt, now, id);
    }
  }

  /** Puts a dead (or failed) job back in the queue with a fresh attempt budget. */
  replay(id: number, now: number): boolean {
    const r = this.db
      .prepare(
        `UPDATE jobs SET status='pending', attempts=0, next_run_at=?, updated_at=? WHERE id=? AND status='dead'`,
      )
      .run(now, now, id);
    return Number(r.changes) > 0;
  }

  replayAllDead(now: number): number {
    const r = this.db
      .prepare(`UPDATE jobs SET status='pending', attempts=0, next_run_at=?, updated_at=? WHERE status='dead'`)
      .run(now, now);
    return Number(r.changes);
  }

  /** After a crash, jobs left in "running" are retried. */
  recoverStuck(now: number): number {
    const r = this.db
      .prepare(`UPDATE jobs SET status='retrying', next_run_at=?, updated_at=? WHERE status='running'`)
      .run(now, now);
    return Number(r.changes);
  }

  get(id: number): Job | undefined {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as unknown as JobRow | undefined;
    return row ? toJob(row) : undefined;
  }

  list(status?: string, limit = 200): Job[] {
    const rows = (
      status
        ? this.db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY id DESC LIMIT ?').all(status, limit)
        : this.db.prepare('SELECT * FROM jobs ORDER BY id DESC LIMIT ?').all(limit)
    ) as unknown as JobRow[];
    return rows.map(toJob);
  }

  stats(): Record<JobStatus | 'total' | 'webhooks', number> {
    const out = { pending: 0, retrying: 0, running: 0, succeeded: 0, dead: 0, total: 0, webhooks: 0 };
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all() as unknown as {
      status: JobStatus;
      n: number;
    }[];
    for (const r of rows) {
      out[r.status] = Number(r.n);
      out.total += Number(r.n);
    }
    out.webhooks = Number((this.db.prepare('SELECT COUNT(*) AS n FROM webhook_events').get() as { n: number }).n);
    return out;
  }

  close(): void {
    this.db.close();
  }
}
