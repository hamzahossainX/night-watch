// Builds docs/TEST_CASES.md from the JSON reports written by the two test suites.
// It runs no tests itself. Produce the reports first (or just use `npm run test:all`):
//   REPORT_JSON=test/reports/run.json    LLM_DISABLED=1 npx tsx test/run.ts
//   REPORT_JSON=test/reports/parser.json npx tsx test/parser_check.ts
// Usage: npx tsx scripts/gen-test-doc.ts [runReport] [parserReport] [outFile]
import fs from 'fs';
import path from 'path';

const ROOT = path.join(__dirname, '..');
const [runPath, parserPath, outPath] = [
  process.argv[2] ?? path.join(ROOT, 'test/reports/run.json'),
  process.argv[3] ?? path.join(ROOT, 'test/reports/parser.json'),
  process.argv[4] ?? path.join(ROOT, 'docs/TEST_CASES.md'),
];

const readJson = (p: string): any => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
const runRep = readJson(runPath);
const parserRep = readJson(parserPath);
if (!runRep && !parserRep) {
  console.error(`No reports found (${runPath}, ${parserPath}). Run the suites with REPORT_JSON first, or use npm run test:all.`);
  process.exit(1);
}

// Descriptions for nights we should not edit (official files). Other nights carry a "description" field.
const FALLBACK_DESC: Record<string, string> = {
  'night0.json':
    'Official Night 0 sample (SIM-swap account takeover). Two failed logins, then a SIM swap that arrives out of order (seq 4 before seq 3). ' +
    'A RULES_UPDATE mid-night rewrites R-ATO-02 and adds R-ATO-03 (2+ failed logins in 45 min and a recent SIM swap: hold). ' +
    'The 15,000 Taka transfer to a new payee is below the 50,000 threshold of R-ATO-02 and has no earlier payment, so only R-ATO-03 fires: HOLD as ACCOUNT_TAKEOVER.',
};

const OK = '✅';
const BAD = '❌';
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const code = (s: string) => '`' + s.replace(/`/g, "'") + '`';
const num = (v: any) => (typeof v === 'number' ? v.toLocaleString('en-US') : JSON.stringify(v));
// First sentence(s) of a description, at least ~60 chars so one-word headings like "Idempotency." get context.
const summaryOf = (s: string) => {
  const parts = s.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) ?? [s];
  let out = '';
  for (const p of parts) {
    out += p;
    if (out.trim().length >= 60) break;
  }
  return out.trim();
};
// Sessions that are actually started in a night (an UNKNOWN_SESSION probe does not count).
const startedSessions = (night: any) =>
  new Set((night.deliveries ?? []).filter((x: any) => x.event?.type === 'SESSION_START').map((x: any) => x.event.session_id));

// ---------- event helpers ----------

function amountStr(e: any): string {
  if (!('amount' in e)) return '**amount missing**';
  if (typeof e.amount !== 'number') return `amount ${code(JSON.stringify(e.amount))}`;
  return `${num(e.amount)} Tk`;
}

function timeStr(e: any): string {
  const ts = e?.ts;
  if (typeof ts !== 'string') return '';
  const m = ts.match(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})(?::(\d{2}))?/);
  if (!m) return code(ts);
  return m[2] && m[2] !== '00' ? `${m[1]}:${m[2]}` : m[1];
}

function keyInputs(e: any, multiSession: boolean): string {
  if (typeof e === 'string') return `raw body ${code(e.length > 50 ? e.slice(0, 50) + '…' : e)}`;
  if (!e || typeof e !== 'object' || Array.isArray(e)) return `raw body ${code(JSON.stringify(e).slice(0, 50))}`;
  const parts: string[] = [];
  if (multiSession && e.session_id) parts.push(`session ${e.session_id}`);
  const memo = () => {
    if ('memo' in e && e.memo !== null) parts.push(`memo ${code(JSON.stringify(e.memo))}`);
  };
  switch (e.type) {
    case 'SESSION_START': {
      const c = e.config ?? {};
      const accts = (c.accounts ?? []).map((a: any) => `${a.account_id} (${num(a.balance)})`).join(', ');
      parts.push(`accounts ${accts || '-'}`, `rules ${c.rules?.version ?? '?'}`, `hold cap ${c.hold_capacity_per_hour}/h`);
      break;
    }
    case 'RULES_UPDATE':
      parts.push(`rules → ${e.rules?.version ?? '?'}`, `default ${e.rules?.default?.decision ?? '?'}`);
      break;
    case 'TRANSFER':
      parts.push(`${e.account_id ?? '?'} → ${e.counterparty?.account_id ?? '?'}`, amountStr(e), `rail ${e.rail ?? '?'}`);
      if (e.geo) parts.push(`geo ${e.geo}`);
      memo();
      break;
    case 'MFS_CASHOUT':
      parts.push(e.account_id ?? '?', amountStr(e), `agent ${e.agent_id ?? '?'}`);
      memo();
      break;
    case 'CARD_TXN':
      parts.push(e.account_id ?? '?', amountStr(e), `card ${e.card_id ?? '?'}`);
      if (e.merchant) parts.push(`merchant ${e.merchant.category ?? '?'}/${e.merchant.country ?? '?'}`);
      if (e.entry_mode) parts.push(e.entry_mode);
      break;
    case 'BILL_PAY':
      parts.push(e.account_id ?? '?', amountStr(e), e.biller_category ?? '');
      break;
    case 'SALARY_CREDIT':
    case 'REMITTANCE_IN':
      parts.push(`${e.account_id ?? '?'} +${typeof e.amount === 'number' ? num(e.amount) + ' Tk' : amountStr(e)}`);
      break;
    case 'LOGIN':
      parts.push('success' in e ? `success ${code(JSON.stringify(e.success))}` : '**success missing**');
      if (e.device_id) parts.push(`device ${e.device_id}`);
      if (e.geo) parts.push(`geo ${e.geo}`);
      break;
    case 'ANALYST_VERDICT':
      parts.push(`${e.verdict ?? '?'} on seq ${e.ref_seq ?? '?'}`);
      break;
    case 'BENEFICIARY_ADD':
      parts.push(`adds payee ${e.beneficiary?.account_id ?? '?'}`);
      break;
    case 'PASSWORD_RESET':
      parts.push(`method ${e.method ?? '?'}`);
      break;
    case 'DEVICE_CHANGE':
    case 'SIM_SWAP':
      if (e.device_id) parts.push(`device ${e.device_id}`);
      break;
    default:
      if (e.account_id) parts.push(e.account_id);
      if ('amount' in e) parts.push(amountStr(e));
  }
  return parts.filter(Boolean).join(', ');
}

function outcome(status: number, body: any): string {
  if (status !== 200 || !body || typeof body !== 'object' || !('decision' in body)) {
    const err = body && typeof body === 'object' && body.error ? body.error : typeof body === 'string' ? body.slice(0, 40) : '';
    return `${status} ${err}`.trim();
  }
  if (body.decision === 'ACK') return 'ACK';
  const codes = (body.reason_codes ?? []).filter((c: string) => c !== 'NONE');
  let s = `**${body.decision}**${codes.length ? ' ' + codes.join(', ') : ''}`;
  if (body.matched_rules?.length) s += ` [${body.matched_rules.join(', ')}]`;
  if ((body.actions ?? []).some((a: any) => a?.type === 'FREEZE')) s += ' +freeze';
  if (typeof body.balance_after === 'number') s += ` · bal ${num(body.balance_after)}`;
  return s;
}

function autoDescription(night: any): string {
  const ds: any[] = night.deliveries ?? [];
  const types = new Map<string, number>();
  const sessions = new Set<string>();
  let raw = 0, ooo = 0, errors = 0, updates = 0;
  for (const d of ds) {
    if (d.raw || typeof d.event !== 'object' || !d.event) raw++;
    else {
      types.set(d.event.type, (types.get(d.event.type) ?? 0) + 1);
      if (d.event.session_id) sessions.add(d.event.session_id);
      if (d.event.type === 'RULES_UPDATE') updates++;
    }
    if (d.wave === 'ooo') ooo++;
    if (d.status !== 200) errors++;
  }
  const bits = [`Events: ${[...types.entries()].map(([t, n]) => `${t} x${n}`).join(', ')}${raw ? `, raw bodies x${raw}` : ''}.`];
  if (sessions.size > 1) bits.push(`${sessions.size} sessions run side by side.`);
  if (ooo) bits.push(`${ooo} deliveries arrive out of order / concurrently.`);
  if (updates) bits.push(`Rules change ${updates} time(s) mid-night.`);
  if (errors) bits.push(`${errors} deliveries expect an error response.`);
  const notes = ds.map((d) => d.note).filter(Boolean);
  if (notes.length) bits.push(`Notes: ${notes.join('; ')}.`);
  return bits.join(' ');
}

function ruleSets(night: any): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const d of night.deliveries ?? []) {
    const e = d.event;
    if (!e || typeof e !== 'object') continue;
    const rs = e.type === 'SESSION_START' ? e.config?.rules : e.type === 'RULES_UPDATE' ? e.rules : null;
    if (!rs) continue;
    const key = JSON.stringify([e.session_id, rs]);
    if (seen.has(key)) continue; // duplicate delivery of the same rule set
    seen.add(key);
    const sessions = startedSessions(night);
    const where = `${e.type} seq ${e.seq}${sessions.size > 1 ? `, session ${e.session_id}` : ''}`;
    const lines = [`**Rule set ${rs.version}** (${where}; default ${rs.default?.decision ?? '?'}${rs.default?.reason && rs.default.reason !== 'NONE' ? ' ' + rs.default.reason : ''})`, ''];
    for (const r of rs.rules ?? []) {
      lines.push(`- ${code(r.id)} p${r.priority}${r.enabled === false ? ' **(disabled)**' : ''}: ${r.text}`);
    }
    if (!(rs.rules ?? []).length) lines.push('- (no rules)');
    out.push(lines.join('\n'));
  }
  return out;
}

// ---------- build ----------

const md: string[] = [];
const now = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
md.push('# Night Watch test cases', '');
md.push(`_Generated by \`scripts/gen-test-doc.ts\` on ${now}. Do not edit by hand: run \`npm run test:all\` to refresh._`, '');

if (runRep) {
  md.push(`**Night replays:** ${runRep.passed}/${runRep.total} deliveries pass ${runRep.passed === runRep.total ? OK : BAD}` + (runRep.base_url ? ` (against ${runRep.base_url})` : ' (in-process handler, LLM disabled)'));
}
if (parserRep) md.push('', `**Parser paraphrases:** ${parserRep.passed}/${parserRep.total} rule texts compile as expected ${parserRep.passed === parserRep.total ? OK : BAD}`);
md.push('');

const nightInfo: { rep: any; night: any; desc: string; anchor: string; title: string }[] = [];
if (runRep) {
  for (const rep of runRep.nights) {
    const file = path.join(ROOT, rep.file);
    const night = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { deliveries: [] };
    const base = path.basename(rep.file);
    const desc = night.description ?? rep.description ?? FALLBACK_DESC[base] ?? autoDescription(night);
    const title = `${base}${night.night ? ` (${night.night})` : ''}`;
    const anchor = title.toLowerCase().replace(/[^a-z0-9 _-]/g, '').replace(/ /g, '-');
    nightInfo.push({ rep, night, desc, anchor, title });
  }

  md.push('## Summary', '');
  md.push('| Night | What it covers | Deliveries | Passed |', '|---|---|---:|:---:|');
  for (const { rep, desc, anchor, title } of nightInfo) {
    const p = rep.deliveries.filter((d: any) => d.pass).length;
    const t = rep.deliveries.length;
    md.push(`| [${esc(title)}](#${anchor}) | ${esc(summaryOf(desc))} | ${t} | ${p}/${t} ${p === t ? OK : BAD} |`);
  }
  if (parserRep) md.push(`| [Parser paraphrases](#parser-paraphrases) | Rule text → compiled rule, one case per text | ${parserRep.total} | ${parserRep.passed}/${parserRep.total} ${parserRep.passed === parserRep.total ? OK : BAD} |`);
  md.push('');
  md.push(
    'How to read the delivery tables: **#** is the delivery index in the file, **seq** the event seq (🔀 = sent in a concurrent out-of-order wave), ' +
      '**time** the event `ts` on the Dhaka clock. **Expected** shows the decision and reason codes, the matched rules in brackets, ' +
      '`+freeze` when a FREEZE action is expected and `bal` for the expected `balance_after`; errors show HTTP status and error code. ' +
      'Expected values are only checked for the fields the test file lists.',
    '',
  );

  for (const { rep, night, desc, title } of nightInfo) {
    const p = rep.deliveries.filter((d: any) => d.pass).length;
    const t = rep.deliveries.length;
    md.push(`## ${title}`, '');
    md.push(`${p}/${t} passed ${p === t ? OK : BAD} · file \`${rep.file}\``, '');
    md.push(desc, '');
    const sets = ruleSets(night);
    if (sets.length) {
      md.push('### Rules', '');
      for (const s of sets) md.push(s, '');
    }
    const sessions = startedSessions(night);
    md.push('### Deliveries', '');
    md.push('| # | seq | type | time | key inputs | expected | result |', '|---:|---:|---|---|---|---|:---:|');
    const fails: string[] = [];
    for (const d of rep.deliveries) {
      const src = night.deliveries?.[d.index] ?? {};
      const ev = src.event;
      const type = d.type ?? (typeof ev === 'object' && ev ? ev.type : null) ?? 'raw';
      let inputs = keyInputs(ev, sessions.size > 1);
      if (src.delay_ms) inputs += `, sent after ${src.delay_ms} ms`;
      if (d.note) inputs += ` — _${d.note}_`;
      const seq = d.seq ?? (typeof ev === 'object' && ev ? ev.seq : null);
      const seqCell = `${seq ?? '-'}${d.wave === 'ooo' ? ' 🔀' : ''}`;
      const exp = outcome(d.expected.status, d.expected.body);
      let res = d.pass ? OK : BAD;
      if (!d.pass) {
        res += ` got ${outcome(d.got.status, d.got.body)}`;
        fails.push(`- #${d.index} seq ${seq ?? '-'} ${type}: ${d.diffs.map((x: string) => code(x)).join('; ')}`);
      }
      md.push(`| ${d.index} | ${seqCell} | ${type} | ${timeStr(ev)} | ${esc(inputs)} | ${esc(exp)} | ${esc(res)} |`);
    }
    md.push('');
    if (fails.length) md.push('**Failures:**', '', ...fails, '');
  }
}

if (parserRep) {
  md.push('## Parser paraphrases', '');
  md.push(
    `${parserRep.passed}/${parserRep.total} passed ${parserRep.passed === parserRep.total ? OK : BAD} · file \`test/parser_cases.json\`, checked by \`test/parser_check.ts\``,
    '',
  );
  md.push(
    'Each rule text must compile to exactly this rule: same facts, operators, value types and child order. ' +
      'A fact written as `unknown:` accepts any `unknown:*` fact; `is_missing` ignores the value.',
    '',
  );
  md.push('| # | Rule text | Expected compiled rule | Result |', '|---:|---|---|:---:|');
  for (const c of parserRep.cases) {
    const res = c.pass ? OK : `${BAD} ${c.diffs.map((x: string) => code(x)).join('; ')}`;
    md.push(`| ${c.index} | ${esc(c.text)} | ${esc(code(JSON.stringify(c.expected)))} | ${esc(res)} |`);
  }
  md.push('');
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, md.join('\n'));
console.log(`wrote ${path.relative(process.cwd(), outPath)}`);
