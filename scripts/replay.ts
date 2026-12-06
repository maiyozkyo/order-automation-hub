// Replay command for the dead-letter queue.
// Usage: npm run replay -- <jobId>     replay one job
//        npm run replay -- --all       replay every dead-letter job
const base = process.env.HUB_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const arg = process.argv[2];

if (!arg) {
  console.error('usage: npm run replay -- <jobId> | --all');
  process.exit(1);
}
const res =
  arg === '--all'
    ? await fetch(`${base}/api/replay-dead`, { method: 'POST' })
    : await fetch(`${base}/api/jobs/${Number(arg)}/replay`, { method: 'POST' });
console.log(res.status, await res.text());
process.exit(res.ok ? 0 : 1);
