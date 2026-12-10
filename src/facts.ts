// Keyword table (Rule Language §2): event fields, built-in facts and features,
// plus the condition evaluator (Rule Language §1.3–1.4).
import { parseTs, parseDate } from './validate';

export const OUT_TYPES = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

export type Key = 'account' | 'customer' | 'card' | 'device' | 'payee';
export type Agg = 'count' | 'sum' | 'max' | 'distinct' | 'since' | 'last';
export type Filter = 'failed' | 'success' | 'big' | 'small' | 'newpayee';

export interface FeatureDef {
  k: string;
  agg: Agg;
  types: string[];
  key: Key;
  w?: number; // window in minutes
  inc?: boolean; // current event counts if it qualifies
  filter?: Filter;
  target?: Key | 'agent'; // distinct-count target
  field?: string; // last-value field
}

const fd = (k: string, agg: Agg, types: string[], key: Key, extra: Partial<FeatureDef> = {}): FeatureDef =>
  ({ k, agg, types, key, inc: false, ...extra });

export const FEATURES: FeatureDef[] = [
  fd('f.agents_90m', 'distinct', ['MFS_CASHOUT'], 'account', { w: 90, inc: true, target: 'agent' }),
  fd('f.bills_20m', 'count', ['BILL_PAY'], 'account', { w: 20 }),
  fd('f.card_30m', 'count', ['CARD_TXN'], 'card', { w: 30 }),
  fd('f.card_cnt_5m', 'count', ['CARD_TXN'], 'card', { w: 5 }),
  fd('f.card_count_10m', 'count', ['CARD_TXN'], 'card', { w: 10 }),
  fd('f.card_max_120m', 'max', ['CARD_TXN'], 'card', { w: 120, inc: true }),
  fd('f.card_max_30m', 'max', ['CARD_TXN'], 'card', { w: 30 }),
  fd('f.card_txn_15m', 'count', ['CARD_TXN'], 'card', { w: 15 }),
  fd('f.cash_count_60m', 'count', ['MFS_CASHOUT'], 'customer', { w: 60 }),
  fd('f.cash_max_45m', 'max', ['MFS_CASHOUT'], 'account', { w: 45 }),
  fd('f.cashouts_10m', 'count', ['MFS_CASHOUT'], 'account', { w: 10 }),
  fd('f.cp_senders_30m', 'distinct', ['TRANSFER'], 'payee', { w: 30, inc: true, target: 'account' }),
  fd('f.cust_amt_60m', 'sum', ['TRANSFER', 'LOGIN'], 'customer', { w: 60 }),
  fd('f.dev_big_60m', 'count', ['TRANSFER', 'MFS_CASHOUT'], 'device', { w: 60, filter: 'big' }),
  fd('f.dev_fail_30m', 'count', ['LOGIN'], 'device', { w: 30, filter: 'failed' }),
  fd('f.dev_people_60m', 'distinct', ['LOGIN', 'TRANSFER'], 'device', { w: 60, target: 'customer' }),
  fd('f.devices_60m', 'distinct', ['LOGIN'], 'customer', { w: 60, target: 'device' }),
  fd('f.failed_25m', 'count', ['LOGIN'], 'customer', { w: 25, filter: 'failed' }),
  ...[20, 30, 45, 60].map((n) => fd(`f.failed_logins_${n}m`, 'count', ['LOGIN'], 'customer', { w: n, filter: 'failed' })),
  fd('f.last_memo', 'last', ['TRANSFER'], 'account', { field: 'memo' }),
  fd('f.last_out_memo', 'last', ['TRANSFER', 'MFS_CASHOUT'], 'account', { field: 'memo' }),
  fd('f.last_reset_method', 'last', ['PASSWORD_RESET'], 'customer', { field: 'method' }),
  fd('f.mins_since_device_change', 'since', ['DEVICE_CHANGE'], 'customer'),
  fd('f.mins_since_fail', 'since', ['LOGIN'], 'customer', { filter: 'failed' }),
  fd('f.mins_since_login', 'since', ['LOGIN'], 'customer', { filter: 'success' }),
  fd('f.mins_since_out', 'since', OUT_TYPES, 'account'),
  fd('f.mins_since_reset', 'since', ['PASSWORD_RESET'], 'customer'),
  fd('f.mins_since_sim_swap', 'since', ['SIM_SWAP'], 'customer'),
  fd('f.new_device', 'last', ['DEVICE_CHANGE'], 'customer', { field: 'new_device_id' }),
  fd('f.out_cnt_60m', 'count', OUT_TYPES, 'account', { w: 60 }),
  ...[10, 15, 20, 25, 30].map((n) => fd(`f.out_count_${n}m`, 'count', OUT_TYPES, 'account', { w: n })),
  fd('f.out_new_sum_90m', 'sum', ['TRANSFER'], 'account', { w: 90, filter: 'newpayee' }),
  fd('f.out_sum_30m_inc', 'sum', OUT_TYPES, 'account', { w: 30, inc: true }),
  ...[15, 30, 60, 90].map((n) => fd(`f.out_sum_${n}m`, 'sum', OUT_TYPES, 'account', { w: n })),
  fd('f.payers_60m', 'distinct', ['TRANSFER'], 'payee', { w: 60, target: 'account' }),
  fd('f.senders_15m', 'distinct', ['TRANSFER'], 'payee', { w: 15, inc: true, target: 'account' }),
  fd('f.senders_to_cp_60m', 'distinct', ['TRANSFER'], 'payee', { w: 60, inc: true, target: 'account' }),
  fd('f.small_card_10m', 'count', ['CARD_TXN'], 'card', { w: 10, filter: 'small' }),
  fd('f.tr_max_60m', 'max', ['TRANSFER'], 'account', { w: 60 }),
];
export const FEATURE_BY_KEY = new Map(FEATURES.map((f) => [f.k, f]));

export const BUILTINS = new Set([
  'account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add',
]);

export const EVENT_FIELDS = new Set([
  'event.type', 'event.amount', 'event.account_id', 'event.customer.id', 'event.customer.segment',
  'event.customer.age_band', 'event.customer.account_age_days', 'event.customer.last_active_days',
  'event.customer.avg_monthly_out', 'event.customer.home_geo', 'event.geo', 'event.device_id',
  'event.rail', 'event.memo', 'event.counterparty.account_id', 'event.counterparty.bank',
  'event.counterparty.name', 'event.counterparty.first_seen', 'event.agent_id', 'event.card_id',
  'event.merchant.id', 'event.merchant.category', 'event.merchant.country', 'event.entry_mode',
  'event.biller_category', 'event.source', 'event.source_country', 'event.success',
  'event.old_device_id', 'event.new_device_id', 'event.method', 'event.beneficiary.account_id',
  'event.beneficiary.bank', 'event.beneficiary.name', 'event.ref_seq', 'event.verdict',
]);

export function isKnownFact(name: string): boolean {
  return EVENT_FIELDS.has(name) || BUILTINS.has(name) || FEATURE_BY_KEY.has(name);
}

// ---------------------------------------------------------------- computing

function keyVal(e: any, key: Key | 'agent'): any {
  switch (key) {
    case 'account': return e.account_id;
    case 'customer': return e.customer?.id;
    case 'card': return e.card_id;
    case 'device': return e.device_id;
    case 'payee': return e.counterparty?.account_id;
    case 'agent': return e.agent_id;
  }
}

const present = (v: any) => v !== undefined && v !== null;
const tsOf = (e: any) => parseTs(e.ts)!;

function passes(e: any, f?: Filter): boolean {
  switch (f) {
    case undefined: return true;
    case 'failed': return e.success === false;
    case 'success': return e.success === true;
    case 'big': return typeof e.amount === 'number' && e.amount >= 10000;
    case 'small': return typeof e.amount === 'number' && e.amount <= 100;
    case 'newpayee': return !present(e.counterparty?.first_seen);
  }
}

export function computeFeature(def: FeatureDef, ev: any, history: any[]): any {
  const kv = keyVal(ev, def.key);
  if (!present(kv)) return null;
  const t = tsOf(ev);
  const qualifies = (e: any) =>
    def.types.includes(e.type) && present(keyVal(e, def.key)) && keyVal(e, def.key) === kv && passes(e, def.filter);

  if (def.agg === 'since' || def.agg === 'last') {
    for (let i = history.length - 1; i >= 0; i--) {
      const e = history[i];
      if (!qualifies(e)) continue;
      if (def.agg === 'since') return Math.floor((t - tsOf(e)) / 60000);
      const v = e[def.field!];
      return present(v) ? v : null;
    }
    return null;
  }

  const lo = t - def.w! * 60000;
  const pool = history.filter((e) => qualifies(e) && tsOf(e) >= lo && tsOf(e) <= t);
  if (def.inc && qualifies(ev)) pool.push(ev);

  switch (def.agg) {
    case 'count': return pool.length;
    case 'sum': return pool.reduce((s, e) => (typeof e.amount === 'number' ? s + e.amount : s), 0);
    case 'max': {
      const xs = pool.filter((e) => typeof e.amount === 'number').map((e) => e.amount);
      return xs.length ? Math.max(...xs) : null;
    }
    case 'distinct': {
      const s = new Set<string>();
      for (const e of pool) {
        const v = keyVal(e, def.target!);
        if (present(v)) s.add(JSON.stringify(v));
      }
      return s.size;
    }
  }
}

export interface Ctx {
  ev: any;
  history: any[];
  availBefore: number;
  fraudPayees: Record<string, 1>;
}

function getPath(o: any, path: string[]): any {
  let cur = o;
  for (const p of path) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

/** Value of a fact for this event; null when missing. */
export function factValue(name: string, c: Ctx): any {
  const ev = c.ev;
  if (EVENT_FIELDS.has(name)) {
    const v = getPath(ev, name.split('.').slice(1));
    return present(v) ? v : null;
  }
  if (FEATURE_BY_KEY.has(name)) return computeFeature(FEATURE_BY_KEY.get(name)!, ev, c.history);
  const isTransfer = ev.type === 'TRANSFER';
  switch (name) {
    case 'account.balance': return c.availBefore;
    case 'txn.hour': return Number(ev.ts.slice(11, 13));
    case 'txn.geo_is_home': return typeof ev.geo === 'string' ? ev.geo === ev.customer.home_geo : null;
    case 'txn.amount_pct_of_monthly_avg':
      return Math.floor((ev.amount * 100) / Math.max(1, ev.customer.avg_monthly_out));
    case 'counterparty.is_new': return isTransfer ? ev.counterparty.first_seen === null : null;
    case 'counterparty.first_seen_days': {
      if (!isTransfer || ev.counterparty.first_seen === null) return null;
      return parseDate(ev.ts.slice(0, 10))! - parseDate(ev.counterparty.first_seen)!;
    }
    case 'counterparty.confirmed_fraud': return isTransfer ? !!c.fraudPayees[ev.counterparty.account_id] : null;
    case 'counterparty.mins_since_beneficiary_add': {
      if (!isTransfer) return null;
      const t = tsOf(ev);
      for (let i = c.history.length - 1; i >= 0; i--) {
        const e = c.history[i];
        if (e.type === 'BENEFICIARY_ADD' && e.customer?.id === ev.customer.id &&
            e.beneficiary?.account_id === ev.counterparty.account_id) {
          return Math.floor((t - tsOf(e)) / 60000);
        }
      }
      return null;
    }
  }
  return null; // not in the keyword table → missing
}

// ---------------------------------------------------------------- evaluation

export type Cond =
  | { fact: string; op: string; value?: any }
  | { all: Cond[] }
  | { any: Cond[] }
  | { not: Cond };

const jsonType = (v: any) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function sameValue(a: any, b: any): boolean {
  return jsonType(a) === jsonType(b) && a === b;
}

export function evalLeaf(op: string, f: any, v: any): boolean {
  if (op === 'is_missing') return !present(f);
  if (!present(f)) return false;
  switch (op) {
    case 'eq': return sameValue(f, v);
    case 'neq': return jsonType(f) === jsonType(v) && f !== v;
    case 'gt': case 'gte': case 'lt': case 'lte': {
      if (typeof f !== 'number' || typeof v !== 'number') return false;
      return op === 'gt' ? f > v : op === 'gte' ? f >= v : op === 'lt' ? f < v : f <= v;
    }
    case 'in': return Array.isArray(v) && v.some((x) => sameValue(f, x));
    case 'not_in': return Array.isArray(v) && !v.some((x) => sameValue(f, x));
    case 'contains_any': {
      if (typeof f !== 'string' || !Array.isArray(v) || v.length === 0) return false;
      const hay = f.normalize('NFC').toLowerCase();
      return v.some((x) => typeof x === 'string' && hay.includes(x.normalize('NFC').toLowerCase()));
    }
  }
  return false;
}

export function evalCond(c: Cond, get: (name: string) => any): boolean {
  if ('all' in c) return c.all.every((x) => evalCond(x, get));
  if ('any' in c) return c.any.some((x) => evalCond(x, get));
  if ('not' in c) return !evalCond(c.not, get);
  return evalLeaf(c.op, get(c.fact), c.value);
}

export function factsRead(c: Cond, out: Set<string>) {
  if ('all' in c) c.all.forEach((x) => factsRead(x, out));
  else if ('any' in c) c.any.forEach((x) => factsRead(x, out));
  else if ('not' in c) factsRead(c.not, out);
  else out.add(c.fact);
}
