// POST /decide: validate → admit in seq order → respond (Problem Statement §5–§8).
import { ApiError, parseAndValidate, payloadKey, MONEY_IN, MONEY_OUT } from './validate';
import { admit, drain, gapDeadline, newNight, Ruleset, Stored } from './engine';
import { compileRuleset } from './compile';
import { getStore } from './store';

export interface Reply { status: number; body: any }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BUDGET_MS = 7000; // grader timeout is 8 s

export async function handleDecide(raw: string): Promise<Reply> {
  const t0 = Date.now();
  let ev: any;
  try {
    ev = parseAndValidate(raw);
  } catch (e) {
    if (e instanceof ApiError) return { status: e.status, body: { error: e.code } };
    throw e;
  }
  const h = payloadKey(ev);
  const store = getStore();
  const sid = ev.session_id;

  // Compile English rules before taking the lock (may be slow if the LLM fallback is used).
  let rs: Ruleset | null | undefined;
  if (ev.type === 'SESSION_START' || ev.type === 'RULES_UPDATE') {
    const src = ev.type === 'SESSION_START' ? ev.config.rules : ev.rules;
    rs = await compileRuleset(src);
  }

  const reply = (s: Stored): Reply => ({ status: s.status, body: s.body });

  if (ev.type === 'SESSION_START') {
    return store.locked(sid, (n) => {
      if (n) {
        const done = n.resp[ev.seq];
        if (done) return { out: reply(done.h === h ? done : { status: 409, body: { error: 'PAYLOAD_MISMATCH' }, h: '' }) };
        return { out: { status: 409, body: { error: 'STALE_SEQ' } } };
      }
      const night = newNight(ev, h, rs ?? null);
      return { save: night, out: reply(night.resp[ev.seq]) };
    });
  }

  // First pass: admit under lock.
  const first = await store.locked<Reply | null>(sid, (n) => {
    if (!n) return { out: { status: 400, body: { error: 'UNKNOWN_SESSION' } } };
    if (MONEY_IN.has(ev.type) || MONEY_OUT.has(ev.type)) {
      if (!n.accounts[ev.account_id]) return { out: { status: 400, body: { error: 'UNKNOWN_ACCOUNT' } } };
      if (ev.type === 'TRANSFER' && ev.rail === 'INTERNAL' && !n.accounts[ev.counterparty.account_id]) {
        return { out: { status: 400, body: { error: 'UNKNOWN_ACCOUNT' } } };
      }
    }
    const r = admit(n, ev, h, Date.now(), rs);
    return { save: n, out: r ? reply(r) : null };
  });
  if (first) return first;

  // Wait for earlier seqs (or the gap timeout), polling the shared state.
  for (;;) {
    await sleep(25);
    const n = await store.peek(sid);
    const done = n?.resp[ev.seq];
    if (done) return reply(done);
    const deadline = n ? gapDeadline(n) : null;
    if (deadline !== null && Date.now() >= deadline) {
      const r = await store.locked<Reply | null>(sid, (m) => {
        if (!m) return { out: null };
        drain(m, Date.now());
        const d = m.resp[ev.seq];
        return { save: m, out: d ? reply(d) : null };
      });
      if (r) return r;
    }
    if (Date.now() - t0 > BUDGET_MS) return { status: 503, body: { error: 'TIMEOUT' } };
  }
}
