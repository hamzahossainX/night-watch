// Night state storage with a per-session lock.
// Memory store for local runs; Upstash Redis for Vercel (stateless functions).
import type { Night } from './engine';

export interface Store {
  /** Run fn while holding the session lock; fn returns the new state to save (or undefined to keep). */
  locked<T>(sid: string, fn: (n: Night | null) => Promise<{ save?: Night; out: T }> | { save?: Night; out: T }): Promise<T>;
  /** Unlocked read, for polling. */
  peek(sid: string): Promise<Night | null>;
  get<T = any>(key: string): Promise<T | null>;
  set(key: string, val: any): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MemoryStore implements Store {
  private nights = new Map<string, string>();
  private kv = new Map<string, string>();
  private chains = new Map<string, Promise<any>>();

  async locked<T>(sid: string, fn: any): Promise<T> {
    const prev = this.chains.get(sid) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    this.chains.set(sid, prev.then(() => mine));
    await prev;
    try {
      const raw = this.nights.get(sid);
      const r = await fn(raw ? JSON.parse(raw) : null);
      if (r.save) this.nights.set(sid, JSON.stringify(r.save));
      return r.out;
    } finally {
      release();
    }
  }
  async peek(sid: string) {
    const raw = this.nights.get(sid);
    return raw ? JSON.parse(raw) : null;
  }
  async get(key: string) {
    const raw = this.kv.get(key);
    return raw ? JSON.parse(raw) : null;
  }
  async set(key: string, val: any) {
    this.kv.set(key, JSON.stringify(val));
  }
}

const TTL_S = 7 * 24 * 3600;
const UNLOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

class RedisStore implements Store {
  constructor(private r: any) {}

  async locked<T>(sid: string, fn: any): Promise<T> {
    const lockKey = `nw:lock:${sid}`;
    const token = Math.random().toString(36).slice(2) + Date.now();
    const start = Date.now();
    for (;;) {
      const ok = await this.r.set(lockKey, token, { nx: true, px: 4000 });
      if (ok) break;
      if (Date.now() - start > 7000) throw new Error('lock timeout');
      await sleep(4 + Math.random() * 8);
    }
    try {
      const raw = await this.r.get(`nw:night:${sid}`);
      const r = await fn(raw ? JSON.parse(raw) : null);
      if (r.save) await this.r.set(`nw:night:${sid}`, JSON.stringify(r.save), { ex: TTL_S });
      return r.out;
    } finally {
      await this.r.eval(UNLOCK, [lockKey], [token]).catch(() => {});
    }
  }
  async peek(sid: string) {
    const raw = await this.r.get(`nw:night:${sid}`);
    return raw ? JSON.parse(raw) : null;
  }
  async get(key: string) {
    const raw = await this.r.get(`nw:kv:${key}`);
    return raw ? JSON.parse(raw) : null;
  }
  async set(key: string, val: any) {
    await this.r.set(`nw:kv:${key}`, JSON.stringify(val), { ex: TTL_S });
  }
}

let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Redis } = require('@upstash/redis');
    store = new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  } else {
    store = new MemoryStore();
  }
  return store;
}
