// Replays test nights (Night 0 format) against handleDecide, or a live URL with BASE_URL=...
// Usage: npx tsx test/run.ts [files...]   (default: test/night0.json + test/cases/*.json)
import fs from 'fs';
import path from 'path';
import { handleDecide } from '../src/handler';

const BASE = process.env.BASE_URL;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(d: any, sid: string): Promise<{ status: number; body: any }> {
  let raw = d.raw ? (typeof d.event === 'string' ? d.event : JSON.stringify(d.event)) : JSON.stringify(d.event);
  if (!d.raw && d.event && typeof d.event === 'object' && typeof d.event.session_id === 'string') {
    raw = JSON.stringify({ ...d.event, session_id: `${d.event.session_id}${sid}` });
  }
  if (BASE) {
    const r = await fetch(`${BASE.replace(/\/$/, '')}/decide`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
    const text = await r.text();
    let body: any;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: r.status, body };
  }
  return handleDecide(raw);
}

const FIELDS = ['decision', 'reason_codes', 'matched_rules', 'actions', 'balance_after', 'error'];

function compare(exp: any, got: any, status: number, expStatus: number): string[] {
  const errs: string[] = [];
  if (status !== expStatus) errs.push(`status ${status} != ${expStatus}`);
  if (!exp || typeof exp !== 'object') return errs;
  for (const f of FIELDS) {
    if (!(f in exp)) continue;
    if (f === 'balance_after' && exp[f] === null && (got?.[f] === undefined || got?.[f] === null)) continue;
    if (JSON.stringify(exp[f]) !== JSON.stringify(got?.[f])) errs.push(`${f}: got ${JSON.stringify(got?.[f])} want ${JSON.stringify(exp[f])}`);
  }
  if (exp.facts && typeof exp.facts === 'object') {
    for (const [k, v] of Object.entries(exp.facts)) {
      const g = got?.facts?.[k];
      if (JSON.stringify(v) !== JSON.stringify(g === undefined ? null : g)) errs.push(`facts.${k}: got ${JSON.stringify(g)} want ${JSON.stringify(v)}`);
    }
    for (const k of Object.keys(got?.facts ?? {})) if (!(k in exp.facts)) errs.push(`facts: extra ${k}=${JSON.stringify(got.facts[k])}`);
  }
  return errs;
}

async function runNight(file: string, sid: string): Promise<[number, number]> {
  const night = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ds: any[] = night.deliveries;
  let pass = 0, total = 0;
  let i = 0;
  while (i < ds.length) {
    // Group consecutive "ooo" deliveries into one concurrent wave.
    const group = [ds[i]];
    if (ds[i].wave === 'ooo') while (i + group.length < ds.length && ds[i + group.length].wave === 'ooo' && (ds[i + group.length].block ?? 0) === (ds[i].block ?? 0)) group.push(ds[i + group.length]);
    const results = await Promise.all(group.map(async (d, k) => {
      if (d.delay_ms) await sleep(d.delay_ms);
      await sleep(k * 40);
      return send(d, sid);
    }));
    group.forEach((d, k) => {
      total++;
      const errs = compare(d.body, results[k].body, results[k].status, d.status);
      const label = d.event && typeof d.event === 'object' ? `seq ${d.event.seq} ${d.event.type}` : 'raw';
      if (errs.length) console.log(`  ✗ ${path.basename(file)} #${i + k} ${label}${d.note ? ` (${d.note})` : ''}\n      ${errs.join('\n      ')}`);
      else pass++;
    });
    i += group.length;
  }
  return [pass, total];
}

(async () => {
  const args = process.argv.slice(2);
  const dir = path.join(__dirname, 'cases');
  const files = args.length ? args : [path.join(__dirname, 'night0.json'), ...(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f)) : [])];
  const sid = `-${Date.now().toString(36)}`;
  let P = 0, T = 0;
  for (const f of files) {
    const [p, t] = await runNight(f, sid);
    console.log(`${p === t ? '✓' : '✗'} ${path.basename(f)}: ${p}/${t}`);
    P += p; T += t;
  }
  console.log(`TOTAL ${P}/${T}`);
  process.exit(P === T ? 0 : 1);
})();
