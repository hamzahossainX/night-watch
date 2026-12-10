// Runs test/parser_cases*.json through parseRuleText and deep-compares the result.
// Exact op and value types; order of all/any children matters.
// Expected fact "unknown:" accepts any fact starting with "unknown:"; is_missing ignores value.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'fs';
import { join, dirname, resolve } from 'path';
import { parseRuleText } from '../src/parser';

type Any = any;
const cases: Any[] = readdirSync(__dirname)
  .filter((f) => /^parser_cases(_\d+)?\.json$/.test(f))
  .sort()
  .flatMap((f) => JSON.parse(readFileSync(join(__dirname, f), 'utf8')));

function sameVal(a: Any, b: Any): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameVal(x, b[i]));
  }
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

let pass = 0;
const fails: number[] = [];
// REPORT_JSON=<path>: also write a per-case JSON report (used by scripts/gen-test-doc.ts).
const REPORT_JSON = process.env.REPORT_JSON;
const report: Any[] = [];
cases.forEach((c, i) => {
  const diffs: string[] = [];
  let got: Any;
  try {
    got = parseRuleText(c.text);
    sameCond(c.expect.when, got.when, 'when', diffs);
    const et = c.expect.then, gt = got.then;
    for (const k of ['decision', 'reason', 'freeze']) if (et[k] !== gt[k]) diffs.push(`then.${k}: expected ${et[k]}, got ${gt[k]}`);
    if (c.expect.stop !== got.stop) diffs.push(`stop: expected ${c.expect.stop}, got ${got.stop}`);
  } catch (err: Any) {
    diffs.push(`THREW: ${err?.message ?? err}`);
  }
  report.push({ index: i, text: c.text, expected: c.expect, got: got ? { when: got.when, then: got.then, stop: got.stop } : null, pass: diffs.length === 0, diffs });
  if (diffs.length === 0) { pass++; return; }
  fails.push(i);
  console.log(`\n#${i} FAIL: ${c.text}`);
  diffs.forEach((d) => console.log(`   - ${d}`));
  console.log(`   expected: ${JSON.stringify(c.expect)}`);
  if (got) console.log(`   got:      ${JSON.stringify({ when: got.when, then: got.then, stop: got.stop })}`);
});
console.log(`\n${pass}/${cases.length} passed${fails.length ? `; failing: ${fails.join(', ')}` : ''}`);
if (REPORT_JSON) {
  mkdirSync(dirname(resolve(REPORT_JSON)), { recursive: true });
  writeFileSync(REPORT_JSON, JSON.stringify({ generated_at: new Date().toISOString(), passed: pass, total: cases.length, cases: report }, null, 1));
}
process.exitCode = fails.length ? 1 : 0;
