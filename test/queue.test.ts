import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { Worker, backoffDelay } from '../src/worker.ts';
import { silentLogger } from '../src/logger.ts';
import { DESTINATIONS, type Connector, type Destination, type Job } from '../src/types.ts';
import { order } from './helpers.ts';

function flaky(dest: Destination, failTimes: number): Connector & { calls: number; failTimes: number } {
  const c = {
    destination: dest, calls: 0, failTimes,
    async deliver() {
      c.calls++;
      if (c.calls <= c.failTimes) throw new Error(`boom ${c.calls}`);
      return 'ok';
    },
  };
  return c;
}

function setup(failTimes: number, maxAttempts = 3) {
  const store = new Store(':memory:');
  let t = 1_000_000;
  const dead: Job[] = [];
  const crm = flaky('crm', failTimes);
  const others = [flaky('sheet', 0), flaky('alert', 0)];
  const worker = new Worker(store, [crm, ...others], silentLogger, { baseMs: 1000, capMs: 60000, now: () => t, onDead: (j) => dead.push(j) });
  store.receive('wh-1', 'orders/create', order(0), DESTINATIONS, maxAttempts, t);
  return { store, worker, crm, dead, advance: (ms: number) => { t += ms; }, now: () => t };
}

const crmJob = (s: Store) => s.list().find((j) => j.destination === 'crm')!;

test('backoff doubles and is capped', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((a) => backoffDelay(a, 1000, 60000)), [1000, 2000, 4000, 8000, 16000]);
  assert.equal(backoffDelay(10, 1000, 60000), 60000);
});

test('one webhook fans out to one job per destination', async () => {
  const { store, worker } = setup(0);
  assert.equal(store.list().length, 3);
  await worker.tick();
  assert.equal(store.stats().succeeded, 3);
});

test('failed job retries with exponential backoff, then succeeds', async () => {
  const { store, worker, crm, advance } = setup(2);
  await worker.tick(); // attempt 1 fails -> retry in 1000 ms
  let j = crmJob(store);
  assert.equal(j.status, 'retrying');
  assert.equal(j.attempts, 1);
  assert.equal(j.lastError, 'boom 1');

  await worker.tick(); // not due yet
  assert.equal(crm.calls, 1);

  advance(1000);
  await worker.tick(); // attempt 2 fails -> retry in 2000 ms
  j = crmJob(store);
  assert.equal(j.attempts, 2);
  assert.equal(j.nextRunAt - j.updatedAt, 2000);

  advance(1999);
  await worker.tick();
  assert.equal(crm.calls, 2);
  advance(1);
  await worker.tick(); // attempt 3 succeeds
  j = crmJob(store);
  assert.equal(j.status, 'succeeded');
  assert.equal(j.attempts, 3);
});

test('exhausted retries move the job to the dead-letter queue and fire the alert hook', async () => {
  const { store, worker, dead, advance } = setup(99, 3);
  for (let i = 0; i < 3; i++) { await worker.tick(); advance(10_000); }
  const j = crmJob(store);
  assert.equal(j.status, 'dead');
  assert.equal(j.attempts, 3);
  assert.equal(j.lastError, 'boom 3');
  assert.equal(dead.length, 1);
  assert.equal(dead[0]!.destination, 'crm');
  // other destinations are unaffected by the failing one
  assert.equal(store.list().filter((x) => x.status === 'succeeded').length, 2);
});

test('replay re-queues a dead job with a fresh budget and it can succeed', async () => {
  const { store, worker, crm, advance, now } = setup(3, 3);
  for (let i = 0; i < 3; i++) { await worker.tick(); advance(10_000); }
  const id = crmJob(store).id;
  assert.equal(crmJob(store).status, 'dead');

  assert.equal(store.replay(id, now()), true);
  assert.equal(crmJob(store).status, 'pending');
  assert.equal(crmJob(store).attempts, 0);
  await worker.tick();
  assert.equal(crmJob(store).status, 'succeeded');
  assert.equal(crm.calls, 4);
  assert.equal(store.replay(id, now()), false, 'only dead jobs can be replayed');
});

test('replayAllDead and crash recovery', async () => {
  const { store, worker, advance, now } = setup(99, 1);
  await worker.tick();
  assert.equal(store.stats().dead, 1);
  assert.equal(store.replayAllDead(now()), 1);
  store.markRunning(crmJob(store).id, now()); // simulate a crash mid-run
  assert.equal(store.recoverStuck(now()), 1);
  advance(1);
  assert.equal(crmJob(store).status, 'retrying');
});
