// LLM fallback benchmark: accuracy + latency of one provider/model on a fixed sample of parser_cases.json.
// Request, prompt and post-processing mirror llmCompile/callProvider in src/compile.ts (SYSTEM is read from
// that file at runtime so it cannot drift). Keys come from env and are never printed.
//
//   npx tsx --env-file=.env.local test/llm_bench.ts --provider groq --model openai/gpt-oss-120b
//   npx tsx --env-file=.env.local test/llm_bench.ts --provider gemini --model gemini-flash-latest --prompt my_system.txt
//
// Flags: --n 40 (sample size, evenly spaced over the 136 cases) | --pace 1500 (ms between calls)
//        --prompt <file> (override SYSTEM; may contain ${SHEET}) | --extra k=v (extra body field, JSON value)
//        --out <file> (write per-case JSON) | --verbose (print every failure diff)
//        --key <i> (use only the i-th key of the env list, 0-based; e.g. --key 0 = first GEMINI_API_KEYS entry)
//        --no-retry (do not retry a 429; every request counts) | stops early on a per-day quota 429
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { isKnownFact, FEATURES, EVENT_FIELDS, BUILTINS } from '../src/facts';

type Any = any;
const args = process.argv.slice(2);
const arg = (k: string, d?: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const provider = arg('provider', 'groq')!;
const N = Number(arg('n', '40'));
const PACE = Number(arg('pace', '1500'));
const HARD_TIMEOUT = 20000; // measure true latency; 3.5 s production timeout is counted separately
const PROD_TIMEOUT = 3500;

const BASES: Record<string, { base: string; env: string; model: string }> = {
  groq: { base: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEYS', model: 'openai/gpt-oss-120b' },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', env: 'GEMINI_API_KEYS', model: 'gemini-flash-latest' },
};
const P = BASES[provider];
if (!P) throw new Error(`unknown provider ${provider}`);
const model = arg('model', P.model)!;
const allKeys = (process.env[P.env] ?? '').split(',').map((k) => k.trim()).filter(Boolean);
const keyIdx = arg('key');
const keys = keyIdx != null ? allKeys.slice(Number(keyIdx), Number(keyIdx) + 1) : allKeys;
if (!keys.length) throw new Error(`${P.env} not set (or --key out of range)`);
const NO_RETRY = args.includes('--no-retry');
let dailyQuota = false;
const extra: Record<string, Any> = {};
args.forEach((a, i) => {
  if (a !== '--extra') return;
  const [k, ...v] = args[i + 1].split('=');
  extra[k] = JSON.parse(v.join('='));
});

// ---- prompt: exactly the SYSTEM template from src/compile.ts unless overridden
function srcSystem(): string {
  const src = readFileSync(join(__dirname, '../src/compile.ts'), 'utf8');
  const m = /const SYSTEM = `([\s\S]*?)`;\n/.exec(src);
  if (!m) throw new Error('SYSTEM not found in src/compile.ts');
  // evaluate the template literal's escapes: ${'${SHEET}'} -> ${SHEET}, \\ -> \
  return m[1].replace("${'${SHEET}'}", '${SHEET}').replace(/\\\\/g, '\\');
}
function keywordSheet(): string {
  const f = FEATURES.map((d) => {
    const parts = [`${d.agg}`, `types=${d.types.join('|')}`, `same ${d.key}`];
    if (d.w) parts.push(`window ${d.w} min before`);
    if (d.inc) parts.push('current event counts');
    if (d.filter) parts.push(`filter=${d.filter}`);
    if (d.target) parts.push(`distinct ${d.target}`);
    if (d.field) parts.push(`value of ${d.field}`);
    return `${d.k}: ${parts.join(', ')}`;
  });
  return [...EVENT_FIELDS, ...BUILTINS].join(', ') + '\nFeatures:\n' + f.join('\n');
}
const promptFile = arg('prompt');
const SYSTEM = (promptFile ? readFileSync(promptFile, 'utf8') : srcSystem()).replace('${SHEET}', keywordSheet());

// ---- post-processing identical to llmCompile
const DECISIONS = new Set(['APPROVE', 'HOLD', 'DECLINE']);
const REASONS = new Set(['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING', 'DORMANT_REACTIVATION', 'NONE']);
const OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing']);
function validCond(c: Any, depth = 0): boolean {
  if (!c || typeof c !== 'object' || depth > 8) return false;
  if (Array.isArray(c.all)) return c.all.every((x: Any) => validCond(x, depth + 1));
  if (Array.isArray(c.any)) return c.any.every((x: Any) => validCond(x, depth + 1));
  if (c.not) return validCond(c.not, depth + 1);
  return typeof c.fact === 'string' && OPS.has(c.op);
}
function scrubUnknown(c: Any): Any {
  if (Array.isArray(c.all)) return { all: c.all.map(scrubUnknown) };
  if (Array.isArray(c.any)) return { any: c.any.map(scrubUnknown) };
  if (c.not) return { not: scrubUnknown(c.not) };
  return { fact: isKnownFact(c.fact) ? c.fact : `unknown:${c.fact}`, op: c.op, value: c.value ?? null };
}
function finish(o: Any): Any {
  if (!o || !validCond(o.when) || !DECISIONS.has(o.then?.decision) || !REASONS.has(o.then?.reason)) return null;
  return {
    when: scrubUnknown(o.when),
    then: { decision: o.then.decision, reason: o.then.reason, freeze: o.then.decision === 'DECLINE' && !!o.then.freeze },
    stop: !!o.stop,
  };
}

// ---- comparison identical to test/parser_check.ts
function sameVal(a: Any, b: Any): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameVal(x, b[i]));
  return typeof a === typeof b && a === b;
}
function sameCond(e: Any, g: Any, path: string, diffs: string[]): void {
  if (!g || typeof g !== 'object') { diffs.push(`${path}: got ${JSON.stringify(g)}`); return; }
  for (const k of ['all', 'any'] as const) {
    if (k in e) {
      if (!(k in g) || !Array.isArray(g[k])) { diffs.push(`${path}: expected ${k}, got ${Object.keys(g).join('/')}`); return; }
      if (g[k].length !== e[k].length) { diffs.push(`${path}.${k}: expected ${e[k].length} children, got ${g[k].length}`); return; }
      e[k].forEach((c: Any, i: number) => sameCond(c, g[k][i], `${path}.${k}[${i}]`, diffs));
      return;
    }
  }
  if ('not' in e) {
    if (!('not' in g)) { diffs.push(`${path}: expected not, got ${Object.keys(g).join('/')}`); return; }
    sameCond(e.not, g.not, `${path}.not`, diffs);
    return;
  }
  if (!('fact' in g)) { diffs.push(`${path}: expected leaf, got ${Object.keys(g).join('/')}`); return; }
  const factOk = e.fact === 'unknown:' ? typeof g.fact === 'string' && g.fact.startsWith('unknown:') : g.fact === e.fact;
  if (!factOk) diffs.push(`${path}.fact: expected ${e.fact}, got ${g.fact}`);
  if (g.op !== e.op) diffs.push(`${path}.op: expected ${e.op}, got ${g.op}`);
  if (e.op !== 'is_missing' && !sameVal(e.value, g.value)) diffs.push(`${path}.value: expected ${JSON.stringify(e.value)}, got ${JSON.stringify(g.value)}`);
}
function compare(exp: Any, got: Any): string[] {
  const diffs: string[] = [];
  if (!got) return ['no valid result'];
  sameCond(exp.when, got.when, 'when', diffs);
  for (const k of ['decision', 'reason', 'freeze']) if (exp.then[k] !== got.then[k]) diffs.push(`then.${k}: expected ${exp.then[k]}, got ${got.then[k]}`);
  if (exp.stop !== got.stop) diffs.push(`stop: expected ${exp.stop}, got ${got.stop}`);
  return diffs;
}

// ---- one call (same body as callProvider), with a single retry on 429
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let kr = 0;
let n429 = 0;
async function call(text: string): Promise<{ ms: number; status: number; raw?: string; err?: string }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const key = keys[kr++ % keys.length];
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), HARD_TIMEOUT);
    const t0 = performance.now();
    try {
      const r = await fetch(`${P.base}/chat/completions`, {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: 'json_object' },
          ...extra,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `RULE TEXT: <<<${text}>>>` },
          ],
        }),
      });
      const body = await r.text();
      const ms = performance.now() - t0;
      if (r.status === 429 && /PerDay/i.test(body)) { n429++; dailyQuota = true; return { ms, status: 429, err: 'daily quota: ' + body.slice(0, 1500) }; }
      if (r.status === 429 && attempt === 0 && !NO_RETRY) {
        n429++;
        const ra = Number(r.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000 + 250, 30000) : 8000;
        console.error(`  429, waiting ${wait} ms`);
        await sleep(wait);
        continue;
      }
      if (r.status === 429) n429++;
      if (!r.ok) return { ms, status: r.status, err: body.slice(0, 1500) };
      const j = JSON.parse(body);
      return { ms, status: r.status, raw: j?.choices?.[0]?.message?.content ?? '' };
    } catch (e: Any) {
      return { ms: performance.now() - t0, status: 0, err: String(e?.message ?? e) };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ms: 0, status: 429, err: '429 twice' };
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : NaN; };

async function main() {
  const all: Any[] = JSON.parse(readFileSync(join(__dirname, 'parser_cases.json'), 'utf8'));
  const idx = [...new Set(Array.from({ length: N }, (_, i) => Math.round((i * (all.length - 1)) / (N - 1))))];
  const rows: Any[] = [];
  console.error(`${provider} ${model}: ${idx.length} cases, pace ${PACE} ms, ${keys.length} key(s)${keyIdx != null ? ' (key #' + keyIdx + ' only)' : ''}, prompt ${promptFile ?? 'src/compile.ts SYSTEM'}`);
  for (const i of idx) {
    const c = all[i];
    const t = Date.now();
    const r = await call(c.text);
    let got: Any = null;
    if (r.raw != null) {
      const m = /\{[\s\S]*\}/.exec(r.raw);
      try { got = m ? finish(JSON.parse(m[0])) : null; } catch { got = null; }
    }
    const diffs = r.err ? [`HTTP ${r.status}: ${r.err}`] : compare(c.expect, got);
    rows.push({ i, ms: Math.round(r.ms), status: r.status, ok: diffs.length === 0, diffs, got, err: r.err, text: c.text, expect: c.expect });
    console.error(`  #${i} ${diffs.length ? 'FAIL' : 'ok  '} ${Math.round(r.ms)} ms${r.err ? ' ' + r.status : ''}`);
    if (dailyQuota) { console.error('  per-day quota hit, stopping early'); break; }
    const left = PACE - (Date.now() - t);
    if (left > 0) await sleep(left);
  }
  const done = rows.filter((r) => !r.err);
  const lat = done.map((r) => r.ms);
  const ok = rows.filter((r) => r.ok).length;
  const okIn = rows.filter((r) => r.ok && r.ms <= PROD_TIMEOUT).length;
  const slow = done.filter((r) => r.ms > PROD_TIMEOUT).length;
  const errs = rows.filter((r) => r.err).length;
  const e429 = rows.filter((r) => r.status === 429).length;
  const e503 = rows.filter((r) => r.status === 503).length;
  const answered = done.length;
  const okAns = done.filter((r) => r.ok).length;
  const summary = {
    provider, model, prompt: promptFile ?? 'src', extra, cases: rows.length,
    accuracy: `${ok}/${rows.length}`, accuracy_within_3500ms: `${okIn}/${rows.length}`,
    p50: Math.round(pct(lat, 50)), p95: Math.round(pct(lat, 95)), max: Math.round(Math.max(...lat)),
    answered: `${okAns}/${answered}`, over_3500ms: slow, errors: errs, err429: e429, err503: e503, http429_seen: n429, daily_quota: dailyQuota,
  };
  if (args.includes('--verbose')) {
    for (const r of rows.filter((x) => !x.ok)) {
      console.log(`\n#${r.i} FAIL (${r.ms} ms): ${r.text}`);
      r.diffs.forEach((d: string) => console.log(`   - ${d}`));
      if (r.got) console.log(`   got: ${JSON.stringify(r.got)}`);
    }
  }
  console.log('\nSUMMARY ' + JSON.stringify(summary));
  const out = arg('out');
  if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
}
main();
