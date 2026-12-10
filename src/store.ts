// Night state storage with a per-session lock.
// Memory store for local runs; Upstash Redis for Vercel (stateless functions).
//
// Redis layout per session:
//   nw:night:<sid>  whole night state (JSON)
//   nw:resp:<sid>   hash seq → stored response JSON (cheap polling for waiting requests)
//   nw:arr:<sid>    hash seq → arrival time ms (an event is in flight; don't give its seq up)
//   nw:lock:<sid>   lock token
import type { Night, Stored } from './engine';

export interface LockResult<T> { save?: Night; out: T; newResp?: Record<string, Stored> }

export interface Store {
  /** Run fn under the session lock with the night and the in-flight arrival markers. */
  locked<T>(sid: string, fn: (n: Night | null, arr: Record<string, number>) => LockResult<T> | Promise<LockResult<T>>): Promise<T>;
  arrive(sid: string, seq: number, at: number): Promise<void>;
  unarrive(sid: string, seq: number): Promise<void>;
  resp(sid: string, seq: number): Promise<Stored | null>;
  get<T = any>(key: string): Promise<T | null>;
  set(key: string, val: any): Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MemoryStore implements Store {
  private nights = new Map<string, string>();
  private resps = new Map<string, Map<string, string>>();
  private arr = new Map<string, Map<string, number>>();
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
      const arr = Object.fromEntries(this.arr.get(sid) ?? new Map());
      const r: LockResult<T> = await fn(raw ? JSON.parse(raw) : null, arr);
      if (r.save) this.nights.set(sid, JSON.stringify(r.save));
      if (r.newResp) {
        const m = this.resps.get(sid) ?? new Map();
        for (const [k, v] of Object.entries(r.newResp)) m.set(k, JSON.stringify(v));
        this.resps.set(sid, m);
      }
      return r.out;
    } finally {
      release();
    }
  }
  async arrive(sid: string, seq: number, at: number) {
    const m = this.arr.get(sid) ?? new Map();
    m.set(String(seq), at);
    this.arr.set(sid, m);
  }
  async unarrive(sid: string, seq: number) {
    this.arr.get(sid)?.delete(String(seq));
  }
  async resp(sid: string, seq: number) {
    const v = this.resps.get(sid)?.get(String(seq));
    return v ? JSON.parse(v) : null;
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
// Save night + new responses and release the lock in one round trip.
const SAVE_UNLOCK = `
redis.call("set", KEYS[1], ARGV[1], "EX", ARGV[2])
if #ARGV > 3 then
  redis.call("hset", KEYS[3], unpack(ARGV, 4, #ARGV))
  redis.call("expire", KEYS[3], ARGV[2])
end
if redis.call("get", KEYS[2]) == ARGV[3] then redis.call("del", KEYS[2]) end
return 1`;

function asMap(v: any): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v) return out;
  if (Array.isArray(v)) {
    for (let i = 0; i + 1 < v.length; i += 2) out[String(v[i])] = Number(v[i + 1]);
  } else {
    for (const [k, x] of Object.entries(v)) out[k] = Number(x);
  }
  return out;
}

class RedisStore implements Store {
  constructor(private r: any) {}

  async locked<T>(sid: string, fn: any): Promise<T> {
    const lockKey = `nw:lock:${sid}`;
    const nightKey = `nw:night:${sid}`;
    const token = Math.random().toString(36).slice(2) + Date.now();
    const start = Date.now();
    for (;;) {
      const ok = await this.r.set(lockKey, token, { nx: true, px: 4000 });
      if (ok) break;
      if (Date.now() - start > 6500) throw new Error('lock timeout');
      await sleep(6 + Math.random() * 14);
    }
    let saved = false;
    try {
      const p = this.r.pipeline();
      p.get(nightKey);
      p.hgetall(`nw:arr:${sid}`);
      const [raw, arrRaw] = await p.exec();
      const r: LockResult<T> = await fn(raw ? JSON.parse(raw) : null, asMap(arrRaw));
      if (r.save) {
        const pairs: string[] = [];
        for (const [k, v] of Object.entries(r.newResp ?? {})) pairs.push(k, JSON.stringify(v));
        await this.r.eval(SAVE_UNLOCK, [nightKey, lockKey, `nw:resp:${sid}`], [JSON.stringify(r.save), String(TTL_S), token, ...pairs]);
        saved = true;
      }
      return r.out;
    } finally {
      if (!saved) await this.r.eval(UNLOCK, [lockKey], [token]).catch(() => {});
    }
  }
  async arrive(sid: string, seq: number, at: number) {
    const p = this.r.pipeline();
    p.hset(`nw:arr:${sid}`, { [String(seq)]: String(at) });
    p.expire(`nw:arr:${sid}`, TTL_S);
    await p.exec();
  }
  async unarrive(sid: string, seq: number) {
    await this.r.hdel(`nw:arr:${sid}`, String(seq));
  }
  async resp(sid: string, seq: number) {
    const v = await this.r.hget(`nw:resp:${sid}`, String(seq));
    return v ? JSON.parse(v) : null;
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

export function redisEnv(): { url?: string; token?: string } {
  return {
    url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
  };
}

export function getStore(): Store {
  if (store) return store;
  const { url, token } = redisEnv();
  if (url && token && process.env.FORCE_MEMORY !== '1') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Redis } = require('@upstash/redis');
    store = new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  } else {
    store = new MemoryStore();
  }
  return store;
}

export function storeKind(): string {
  return getStore() instanceof RedisStore ? 'redis' : 'memory';
}
