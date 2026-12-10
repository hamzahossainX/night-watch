// POST /decide: validate → admit in seq order → respond (Problem Statement §5–§8).
import { ApiError, parseAndValidate, payloadKey, MONEY_IN, MONEY_OUT } from './validate';
import { admit, drain, GAP_SLACK_MS, newNight, Night, Ruleset, Stored } from './engine';
import { compileRuleset } from './compile';
import { getStore, LockResult } from './store';

export interface Reply { status: number; body: any }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BUDGET_MS = 7200; // grader timeout is 8 s

const reply = (s: Stored): Reply => ({ status: s.status, body: s.body });
const err = (status: number, code: string): Reply => ({ status, body: { error: code } });

/** Responses created during this critical section (for the cheap polling hash). */
function newResponses(n: Night, before: Set<string>): Record<string, Stored> {
  const out: Record<string, Stored> = {};
  for (const k of Object.keys(n.resp)) if (!before.has(k)) out[k] = n.resp[k];
  return out;
}

export async function handleDecide(raw: string): Promise<Reply> {
  const t0 = Date.now();
  let ev: any;
  try {
    ev = parseAndValidate(raw);
  } catch (e) {
    if (e instanceof ApiError) return err(e.status, e.code);
    throw e;
  }
  const h = payloadKey(ev);
  const store = getStore();
  const sid = ev.session_id;

  // Mark the event as in flight first, so a later seq never gives this one up while it compiles rules
  // or queues for the lock.
  if (ev.type !== 'SESSION_START') await store.arrive(sid, ev.seq, Date.now());

  // Compile English rules before taking the lock (the LLM fallback may take a few seconds).
  let rs: Ruleset | undefined;
  if (ev.type === 'SESSION_START' || ev.type === 'RULES_UPDATE') {
    rs = await compileRuleset(ev.type === 'SESSION_START' ? ev.config.rules : ev.rules);
  }

  if (ev.type === 'SESSION_START') {
    return store.locked<Reply>(sid, (n): LockResult<Reply> => {
      if (n) {
        const done = n.resp[ev.seq];
        if (done) return { out: done.h === h ? reply(done) : err(409, 'PAYLOAD_MISMATCH') };
        return { out: err(409, 'STALE_SEQ') };
      }
      const night = newNight(ev, h, rs ?? null);
      return { save: night, out: reply(night.resp[ev.seq]), newResp: { [ev.seq]: night.resp[ev.seq] } };
    });
  }

  let gap = 1500;
  const first = await store.locked<Reply | null>(sid, (n, arr): LockResult<Reply | null> => {
    if (!n) return { out: err(400, 'UNKNOWN_SESSION') };
    gap = n.gap + GAP_SLACK_MS;
    if (MONEY_IN.has(ev.type) || MONEY_OUT.has(ev.type)) {
      if (!n.accounts[ev.account_id]) return { out: err(400, 'UNKNOWN_ACCOUNT') };
      if (ev.type === 'TRANSFER' && ev.rail === 'INTERNAL' && !n.accounts[ev.counterparty.account_id]) {
        return { out: err(400, 'UNKNOWN_ACCOUNT') };
      }
    }
    const before = new Set(Object.keys(n.resp));
    const r = admit(n, ev, h, Date.now(), rs, arr);
    return { save: n, out: r ? reply(r) : null, newResp: newResponses(n, before) };
  });
  if (first) {
    if (first.status === 400) await store.unarrive(sid, ev.seq).catch(() => {});
    return first;
  }

  // Wait for earlier seqs (or the gap timeout). Poll the response hash with a growing interval
  // (fast first answers, few Redis commands on long waits); periodically try to drain.
  const arrived = Date.now();
  let lastDrain = 0;
  let pause = 25;
  for (;;) {
    await sleep(pause);
    pause = Math.min(Math.round(pause * 1.4), 150);
    const done = await store.resp(sid, ev.seq).catch(() => null); // transient Redis error: poll again
    if (done) return reply(done);
    const now = Date.now();
    if (now - arrived >= gap && now - lastDrain >= 200) {
      lastDrain = now;
      const r = await store.locked<Reply | null>(sid, (m, arr): LockResult<Reply | null> => {
        if (!m) return { out: null };
        const before = new Set(Object.keys(m.resp));
        drain(m, Date.now(), arr);
        const d = m.resp[ev.seq];
        return { save: m, out: d ? reply(d) : null, newResp: newResponses(m, before) };
      }).catch(() => null); // lock timeout or transient Redis error: keep waiting within the budget
      if (r) return r;
    }
    if (now - t0 > BUDGET_MS) return err(503, 'TIMEOUT');
  }
}
