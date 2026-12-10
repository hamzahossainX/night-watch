// Diagnostics (not graded): which store is live and the Redis round-trip time from this region.
import { storeKind, getStore } from '../src/store';

export default {
  async fetch(): Promise<Response> {
    const kind = storeKind();
    const s = getStore();
    const t: number[] = [];
    for (let i = 0; i < 5; i++) {
      const a = Date.now();
      await s.get('diag-ping');
      t.push(Date.now() - a);
    }
    const llm = { groq: !!process.env.GROQ_API_KEYS, gemini: !!process.env.GEMINI_API_KEYS };
    return Response.json({ store: kind, redis_rtt_ms: t, region: process.env.VERCEL_REGION ?? null, llm });
  },
};
