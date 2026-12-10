// One simulated night: ordering, idempotency, ledger and the decision pipeline
// (Problem Statement §6, §10).
import { MONEY_IN, MONEY_OUT, parseTs } from './validate';
import { Cond, Ctx, evalCond, factValue, factsRead } from './facts';

export interface CompiledRule {
  id: string;
  priority: number;
  enabled: boolean;
  when: Cond;
  then: { decision: 'APPROVE' | 'HOLD' | 'DECLINE'; reason: string; freeze: boolean };
  stop: boolean;
}
export interface Ruleset {
  version: string;
  default: { decision: string; reason: string };
  rules: CompiledRule[] | null; // null = compilation failed (default only)
}
export interface Stored { status: number; body: any; h: string }

export interface Night {
  sid: string;
  cap: number; // hold capacity per hour
  gap: number; // gap timeout ms
  accounts: Record<string, 1>;
  ruleset: Ruleset;
  next: number;
  resp: Record<string, Stored>;
  pending: Record<string, { ev: any; h: string; at: number; rs?: Ruleset | null }>;
  avail: Record<string, number>;
  frozen: Record<string, 1>;
  holds: Record<string, { acct: string; amount: number; open: boolean; to?: string }>;
  holdHours: Record<string, number>;
  hist: any[];
  fraudPayees: Record<string, 1>;
  payeeBySeq: Record<string, string>;
}

export const ACK = { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };
const ERR = (status: number, code: string, h = ''): Stored => ({ status, body: { error: code }, h });

export function newNight(ev: any, h: string, rs: Ruleset | null): Night {
  const c = ev.config;
  const n: Night = {
    sid: ev.session_id,
    cap: c.hold_capacity_per_hour,
    gap: c.gap_timeout_ms,
    accounts: {},
    ruleset: rs ?? { version: c.rules?.version ?? '', default: c.rules?.default ?? { decision: 'APPROVE', reason: 'NONE' }, rules: null },
    next: ev.seq + 1,
    resp: {},
    pending: {},
    avail: {},
    frozen: {},
    holds: {},
    holdHours: {},
    hist: [],
    fraudPayees: {},
    payeeBySeq: {},
  };
  for (const a of c.accounts) {
    n.accounts[a.account_id] = 1;
    n.avail[a.account_id] = a.balance;
  }
  n.resp[ev.seq] = rs && rs.rules !== null ? { status: 200, body: ACK, h } : ERR(422, 'COMPILATION_FAILED', h);
  n.hist.push(slim(ev));
  return n;
}

/** History keeps the fields features read; drops the bulky rules/config. */
function slim(ev: any) {
  const { config, rules, received_at, ...rest } = ev;
  return rest;
}

function addHistory(n: Night, ev: any) {
  n.hist.push(slim(ev));
}

// ---------------------------------------------------------------- ordering

/** Process every event that can be processed now, in seq order. */
// Longer than the slowest rule compile (6 s LLM budget), so a RULES_UPDATE that is still compiling is never given up.
const IN_FLIGHT_MS = 6500;
// Extra wait before a missing seq is given up. A burst can land on cold instances whose requests reach us
// later than the gap timeout; a late copy of a truly dropped event comes at least 4 s after its slot was
// given up (PS §6.2), so 2 s of slack cannot let a late copy in.
export const GAP_SLACK_MS = 2000;

export function drain(n: Night, now: number, arr: Record<string, number> = {}) {
  for (;;) {
    const p = n.pending[n.next];
    if (p) {
      delete n.pending[n.next];
      const r = processEvent(n, p.ev, p.rs);
      r.h = p.h;
      n.resp[n.next] = r;
      n.next++;
      continue;
    }
    const waiting = Object.keys(n.pending).map(Number);
    if (waiting.length === 0) return;
    const first = Math.min(...waiting);
    const since = Math.min(...waiting.map((s) => n.pending[s].at));
    if (now - since < n.gap + GAP_SLACK_MS) return;
    // A missing seq whose request already arrived is still queueing for the lock: wait for it.
    for (const [k, at] of Object.entries(arr)) {
      const s = Number(k);
      if (s >= n.next && s < first && !n.resp[s] && now - at < IN_FLIGHT_MS) return;
    }
    // Give up every missing seq below the first waiting event (any seq < next without a response is stale).
    n.next = first;
  }
}

/** Admit a validated event: returns a stored response if final now, else null (caller waits). */
export function admit(n: Night, ev: any, h: string, now: number, rs?: Ruleset | null, arr: Record<string, number> = {}): Stored | null {
  const seq = ev.seq;
  const done = n.resp[seq];
  if (done) return done.h === h ? done : ERR(409, 'PAYLOAD_MISMATCH');
  if (seq < n.next) return ERR(409, 'STALE_SEQ');
  const p = n.pending[seq];
  if (p) {
    if (p.h !== h) return ERR(409, 'PAYLOAD_MISMATCH');
  } else {
    n.pending[seq] = { ev, h, at: now, rs };
  }
  drain(n, now, arr);
  return n.resp[seq] ?? null;
}

// ---------------------------------------------------------------- processing

const moneyEvent = (t: string) => MONEY_IN.has(t) || MONEY_OUT.has(t);

function processEvent(n: Night, ev: any, rs?: Ruleset | null): Stored {
  switch (ev.type) {
    case 'RULES_UPDATE': {
      addHistory(n, ev);
      if (!rs || rs.rules === null) return ERR(422, 'COMPILATION_FAILED');
      n.ruleset = rs;
      return { status: 200, body: ACK, h: '' };
    }
    case 'ANALYST_VERDICT':
      verdict(n, ev);
      addHistory(n, ev);
      return { status: 200, body: ACK, h: '' };
  }
  if (!moneyEvent(ev.type)) {
    addHistory(n, ev);
    return { status: 200, body: ACK, h: '' };
  }
  const body = money(n, ev);
  addHistory(n, ev);
  return { status: 200, body, h: '' };
}

function verdict(n: Night, ev: any) {
  const ref = String(ev.ref_seq);
  const hold = n.holds[ref];
  if (hold && hold.open && ev.ref_seq < ev.seq) {
    hold.open = false;
    if (ev.verdict === 'FRAUD') {
      n.avail[hold.acct] += hold.amount; // released
    } else if (hold.to) {
      n.avail[hold.to] += hold.amount; // captured; internal payee credited
    }
  }
  if (ev.verdict === 'FRAUD' && n.payeeBySeq[ref] !== undefined && ev.ref_seq < ev.seq) {
    n.fraudPayees[n.payeeBySeq[ref]] = 1;
  }
}

function explain(decision: string, matched: CompiledRule[], codes: string[], facts: Record<string, any>, why?: string) {
  const f = Object.entries(facts).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
  const by = matched.length ? `matched ${matched.map((r) => r.id).join(', ')}` : 'no rule matched (default)';
  return `${decision} (${codes.join(', ')}): ${why ?? by}${f ? `; facts: ${f}` : ''}.`;
}

function money(n: Night, ev: any) {
  const acct = ev.account_id;
  const amount = ev.amount;

  // 1. Money coming in.
  if (MONEY_IN.has(ev.type)) {
    n.avail[acct] += amount;
    return {
      decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [],
      balance_after: n.avail[acct], facts: {},
      explanation: `APPROVE: incoming ${ev.type} of ${amount} Taka is always credited.`,
    };
  }
  if (ev.type === 'TRANSFER') n.payeeBySeq[ev.seq] = ev.counterparty.account_id;

  // 2. Frozen account.
  if (n.frozen[acct]) {
    return {
      decision: 'DECLINE', reason_codes: ['ACCOUNT_FROZEN'], matched_rules: [], actions: [],
      balance_after: n.avail[acct], facts: {},
      explanation: `DECLINE: account ${acct} is frozen.`,
    };
  }
  // 3. Funds.
  if (n.avail[acct] < amount) {
    return {
      decision: 'DECLINE', reason_codes: ['INSUFFICIENT_FUNDS'], matched_rules: [], actions: [],
      balance_after: n.avail[acct], facts: {},
      explanation: `DECLINE: available balance ${n.avail[acct]} is lower than ${amount}.`,
    };
  }

  // 4. Rule engine.
  const ctx: Ctx = { ev, history: n.hist, availBefore: n.avail[acct], fraudPayees: n.fraudPayees };
  const cache = new Map<string, any>();
  const get = (name: string) => {
    if (!cache.has(name)) cache.set(name, factValue(name, ctx));
    return cache.get(name);
  };
  const rs = n.ruleset;
  const enabled = (rs.rules ?? []).filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const read = new Set<string>();
  for (const r of enabled) factsRead(r.when, read);
  const facts: Record<string, any> = {};
  for (const name of read) {
    if (name.startsWith('event.') || !(name.startsWith('f.') || name.includes('.'))) continue;
    if (name.startsWith('unknown')) continue;
    facts[name] = get(name);
  }

  const matched: CompiledRule[] = [];
  for (const r of enabled) {
    if (evalCond(r.when, get)) {
      matched.push(r);
      if (r.stop) break;
    }
  }

  let decision: string;
  let codes: string[];
  if (matched.length === 0) {
    decision = rs.default.decision;
    codes = [rs.default.reason];
  } else {
    const rank = { APPROVE: 0, HOLD: 1, DECLINE: 2 } as Record<string, number>;
    decision = matched.reduce((d, r) => (rank[r.then.decision] > rank[d] ? r.then.decision : d), 'APPROVE');
    codes = [];
    for (const r of matched) if (r.then.reason !== 'NONE' && !codes.includes(r.then.reason)) codes.push(r.then.reason);
    if (codes.length === 0) codes = ['NONE'];
  }
  const matchedIds = matched.map((r) => r.id);

  // 5. Hold capacity (by the Dhaka hour in which the event happened).
  const hourKey = ev.ts.slice(0, 13);
  let why: string | undefined;
  if (decision === 'HOLD') {
    if ((n.holdHours[hourKey] ?? 0) >= n.cap) {
      decision = 'APPROVE';
      codes = ['HOLD_CAPACITY_EXCEEDED'];
      why = `rules said HOLD (${matchedIds.join(', ')}) but this hour's analyst capacity (${n.cap}) is used up`;
    } else {
      n.holdHours[hourKey] = (n.holdHours[hourKey] ?? 0) + 1;
    }
  }

  // 6. Freeze.
  const actions: any[] = [];
  if (decision === 'DECLINE' && matched.some((r) => r.then.decision === 'DECLINE' && r.then.freeze)) {
    actions.push({ type: 'FREEZE', account_id: acct });
    n.frozen[acct] = 1;
  }

  // 7. Apply and store.
  const internalTo = ev.type === 'TRANSFER' && ev.rail === 'INTERNAL' ? ev.counterparty.account_id : undefined;
  if (decision === 'APPROVE') {
    n.avail[acct] -= amount;
    if (internalTo !== undefined && n.avail[internalTo] !== undefined) n.avail[internalTo] += amount;
  } else if (decision === 'HOLD') {
    n.avail[acct] -= amount;
    n.holds[ev.seq] = { acct, amount, open: true, to: internalTo };
  }

  return {
    decision, reason_codes: codes, matched_rules: matchedIds, actions,
    balance_after: n.avail[acct], facts,
    explanation: explain(decision, matched, codes, facts, why),
  };
}

export const tsMs = parseTs;
