// Request validation: every check here is stateless (Problem Statement §8.4).
// Stateful checks (UNKNOWN_SESSION, UNKNOWN_ACCOUNT, duplicates) live in the engine.

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const EVENT_TYPES = new Set([
  'ANALYST_VERDICT', 'BENEFICIARY_ADD', 'BILL_PAY', 'CARD_TXN', 'DEVICE_CHANGE', 'LOGIN',
  'MFS_CASHOUT', 'PASSWORD_RESET', 'REMITTANCE_IN', 'RULES_UPDATE', 'SALARY_CREDIT',
  'SESSION_END', 'SESSION_START', 'SIM_SWAP', 'TRANSFER',
]);
export const MONEY_IN = new Set(['SALARY_CREDIT', 'REMITTANCE_IN']);
export const MONEY_OUT = new Set(['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY']);

const SEGMENTS = ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'];
const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'];
const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'];
const ENTRY_MODES = ['ONLINE', 'POS'];
const VERDICTS = ['FRAUD', 'LEGIT'];

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

/** Milliseconds since epoch for a valid timestamp, or null. */
export function parseTs(v: any): number | null {
  if (typeof v !== 'string') return null;
  const m = TS_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 59) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s) - 6 * 3600 * 1000;
}

export function parseDate(v: any): number | null {
  if (typeof v !== 'string') return null;
  const m = DATE_RE.exec(v);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  if (!validDate(y, mo, d)) return null;
  return Date.UTC(y, mo - 1, d) / 86400000;
}

const isObj = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: any) => typeof v === 'number' && Number.isInteger(v);

type Check = (v: any) => boolean;
const str: Check = (v) => typeof v === 'string';
const int0: Check = (v) => isInt(v) && v >= 0;
const pos: Check = (v) => isInt(v) && v > 0;
const bool: Check = (v) => typeof v === 'boolean';
const oneOf = (xs: string[]): Check => (v) => typeof v === 'string' && xs.includes(v);

/** Required field: absent or null → MISSING_FIELD; wrong → INVALID_FIELD. */
function req(o: any, k: string, ok: Check) {
  if (!(k in o) || o[k] === null || o[k] === undefined) throw new ApiError(400, 'MISSING_FIELD');
  if (!ok(o[k])) throw new ApiError(400, 'INVALID_FIELD');
}

function block(o: any, k: string, fields: Record<string, Check>) {
  if (!(k in o) || o[k] === null) throw new ApiError(400, 'MISSING_FIELD');
  if (!isObj(o[k])) throw new ApiError(400, 'INVALID_FIELD');
  for (const [f, c] of Object.entries(fields)) req(o[k], f, c);
}

const CUSTOMER = {
  id: str, segment: oneOf(SEGMENTS), age_band: oneOf(AGE_BANDS), account_age_days: int0,
  last_active_days: int0, avg_monthly_out: int0, home_geo: str,
};

function customer(e: any) { block(e, 'customer', CUSTOMER); }
function money(e: any) { req(e, 'account_id', str); req(e, 'amount', pos); }
function optMemo(e: any) {
  if ('memo' in e && e.memo !== null && typeof e.memo !== 'string') throw new ApiError(400, 'INVALID_FIELD');
}

const TYPE_CHECKS: Record<string, (e: any) => void> = {
  ANALYST_VERDICT: (e) => { req(e, 'ref_seq', pos); req(e, 'verdict', oneOf(VERDICTS)); },
  BENEFICIARY_ADD: (e) => { customer(e); block(e, 'beneficiary', { account_id: str, bank: str, name: str }); },
  BILL_PAY: (e) => { customer(e); money(e); req(e, 'biller_category', str); },
  CARD_TXN: (e) => {
    customer(e); money(e); req(e, 'card_id', str);
    block(e, 'merchant', { id: str, category: str, country: str });
    req(e, 'entry_mode', oneOf(ENTRY_MODES));
  },
  DEVICE_CHANGE: (e) => { customer(e); req(e, 'old_device_id', str); req(e, 'new_device_id', str); },
  LOGIN: (e) => { customer(e); req(e, 'device_id', str); req(e, 'geo', str); req(e, 'success', bool); },
  MFS_CASHOUT: (e) => { customer(e); money(e); req(e, 'agent_id', str); req(e, 'geo', str); optMemo(e); },
  PASSWORD_RESET: (e) => { customer(e); req(e, 'device_id', str); req(e, 'method', str); },
  REMITTANCE_IN: (e) => { customer(e); money(e); req(e, 'source_country', str); },
  RULES_UPDATE: (e) => { req(e, 'rules', isObj); },
  SALARY_CREDIT: (e) => { customer(e); money(e); req(e, 'source', str); },
  SESSION_END: () => {},
  SESSION_START: (e) => {
    req(e, 'config', isObj);
    const c = e.config;
    req(c, 'night_start', (v) => parseTs(v) !== null);
    req(c, 'night_end', (v) => parseTs(v) !== null);
    req(c, 'hold_capacity_per_hour', int0);
    req(c, 'gap_timeout_ms', int0);
    req(c, 'accounts', Array.isArray);
    for (const a of c.accounts) {
      if (!isObj(a)) throw new ApiError(400, 'INVALID_FIELD');
      req(a, 'account_id', str); req(a, 'customer_id', str); req(a, 'balance', int0);
    }
    req(c, 'rules', isObj);
  },
  SIM_SWAP: (e) => { customer(e); },
  TRANSFER: (e) => {
    customer(e); money(e);
    req(e, 'rail', oneOf(RAILS)); req(e, 'device_id', str); req(e, 'geo', str);
    if (!('counterparty' in e) || e.counterparty === null) throw new ApiError(400, 'MISSING_FIELD');
    const cp = e.counterparty;
    if (!isObj(cp)) throw new ApiError(400, 'INVALID_FIELD');
    req(cp, 'account_id', str); req(cp, 'bank', str); req(cp, 'name', str);
    if (!('first_seen' in cp)) throw new ApiError(400, 'MISSING_FIELD');
    if (cp.first_seen !== null && parseDate(cp.first_seen) === null) throw new ApiError(400, 'INVALID_FIELD');
    optMemo(e);
  },
};

/** Parse the raw body. Throws ApiError for any stateless problem. */
export function parseAndValidate(raw: string): any {
  let e: any;
  try {
    e = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'MALFORMED_JSON');
  }
  if (!isObj(e)) throw new ApiError(400, 'MALFORMED_JSON');

  req(e, 'session_id', str);
  req(e, 'seq', pos);
  if (!('type' in e) || e.type === null) throw new ApiError(400, 'MISSING_FIELD');
  if (typeof e.type !== 'string') throw new ApiError(400, 'INVALID_FIELD');
  if (!EVENT_TYPES.has(e.type)) throw new ApiError(400, 'UNKNOWN_TYPE');
  req(e, 'ts', (v) => parseTs(v) !== null);
  req(e, 'received_at', (v) => parseTs(v) !== null);
  if (parseTs(e.received_at)! < parseTs(e.ts)!) throw new ApiError(400, 'INVALID_FIELD');

  TYPE_CHECKS[e.type](e);
  return e;
}

/** Canonical payload used to detect duplicates vs PAYLOAD_MISMATCH (received_at excluded: network metadata). */
export function payloadKey(e: any): string {
  const canon = (v: any): any => {
    if (Array.isArray(v)) return v.map(canon);
    if (isObj(v)) {
      const o: any = {};
      for (const k of Object.keys(v).sort()) o[k] = canon(v[k]);
      return o;
    }
    return v;
  };
  const { received_at, ...rest } = e;
  return JSON.stringify(canon(rest));
}
