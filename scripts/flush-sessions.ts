// Delete per-session state (nw:night/resp/arr/lock:*) from Redis, keeping the LLM compile cache (nw:kv:*).
// Run before the grading window so replays of public nights (e.g. S-014) start clean:
//   npx tsx --env-file=.env.production.local scripts/flush-sessions.ts [--dry-run]
import { Redis } from '@upstash/redis';
import { redisEnv } from '../src/store';

async function main(): Promise<void> {
  const { url, token } = redisEnv();
  if (!url || !token) throw new Error('Redis env not set (UPSTASH_REDIS_REST_URL/TOKEN or KV_REST_API_URL/TOKEN)');
  const dry = process.argv.includes('--dry-run');
  const redis = new Redis({ url, token, automaticDeserialization: false });
  let total = 0;
  for (const prefix of ['nw:night:', 'nw:resp:', 'nw:arr:', 'nw:lock:']) {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, { match: `${prefix}*`, count: 500 });
      cursor = String(next);
      if (keys.length && !dry) await redis.del(...keys);
      total += keys.length;
    } while (cursor !== '0');
  }
  console.log(`${dry ? 'would delete' : 'deleted'} ${total} session keys`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
