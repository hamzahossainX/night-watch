// Deterministic English → rule compiler, following the desk's conventions
// (Rule Language §1.7). Every phrase is linked to one keyword of the table.
import { Cond, FEATURES, FeatureDef, Key, Agg, Filter, OUT_TYPES } from './facts';

export interface ParsedRule {
  when: Cond;
  then: { decision: 'APPROVE' | 'HOLD' | 'DECLINE'; reason: string; freeze: boolean };
  stop: boolean;
  unknown: string[]; // leaves we could not link to the keyword table
}

// ------------------------------------------------------------ tokens
// Quoted values become ⟦Qn⟧, parenthesised asides become ⟦Pn⟧ (kept for leaf analysis).

interface Toks { q: string[]; p: string[] }

const Q_RE = /⟦Q(\d+)⟧/g;
const P_RE = /⟦P(\d+)⟧/g;

function protect(text: string): { s: string; t: Toks } {
  const t: Toks = { q: [], p: [] };
  // Quoted values are kept exactly (RL §1.7), so curly apostrophes are only straightened outside them.
  let s = text.replace(/[“”]/g, '"');
  s = s.replace(/"([^"]*)"/g, (_, v) => {
    t.q.push(v);
    return ` ⟦Q${t.q.length - 1}⟧ `;
  });
  s = s.replace(/[‘’]/g, "'");
  s = s.toLowerCase().replace(/⟦q(\d+)⟧/g, '⟦Q$1⟧');
  // Parentheses (innermost first).
  for (let i = 0; i < 5; i++) {
    s = s.replace(/\(([^()]*)\)/g, (_, v) => {
      t.p.push(v);
      return ` ⟦P${t.p.length - 1}⟧ `;
    });
  }
  s = s.replace(/[–—]/g, ', ').replace(/\s+/g, ' ').trim();
  return { s, t };
}

const expandP = (s: string, t: Toks) => s.replace(P_RE, (_, i) => `( ${t.p[+i]} )`);

// ------------------------------------------------------------ normalisation

const KIND = '(?:transfers?|mfs cash-? ?outs?|cash-? ?outs?|card payments?|bill payments?|logins?|log-?ins?)';

function normalise(s: string): string {
  s = s.replace(/\bcan't\b/g, 'cannot').replace(/\bdoesn't\b/g, 'does not').replace(/\bisn't\b/g, 'is not')
    .replace(/\bhasn't\b/g, 'has not').replace(/\bhaven't\b/g, 'have not').replace(/\bwasn't\b/g, 'was not')
    .replace(/\bdidn't\b/g, 'did not').replace(/\bit's\b/g, 'it is').replace(/\bthere's\b/g, 'there is');
  // Comparator tails that contain "or" must not split lists.
  s = s.replace(/\bor (more|less|fewer|greater|higher|lower|older|younger|longer|earlier|later)\b(?! than)/g, 'or_$1');
  s = s.replace(/\b(missing) or (null)\b|\b(null) or (missing)\b/g, 'missing_or_null').replace(/\b(city|town) or (district)\b/g, '$1/$2');
  // Joined lists of event kinds are one noun phrase.
  const re = new RegExp(`(${KIND})(?:,? (?:or|and) |, )(${KIND})`, 'g');
  for (let i = 0; i < 4; i++) s = s.replace(re, '$1 / $2');
  // Fillers.
  s = s.replace(/\bon top of (both of )?(those|that|these|this)( two)?,?/g, ' ')
    .replace(/\bin addition,?/g, ' ').replace(/\bas well as\b/g, 'and')
    .replace(/\b(?!of\b)(\w+|\d+) (things|conditions) (all )?(come together|are (all )?true|hold|happen|apply|are met)\s*:?/g, 'all of these:')
    .replace(/\b(all|each) of the following( conditions)?( (are|is) (true|met))?\s*:?/g, 'all of these:')
    .replace(/\b(any|at least one|any one) of the following( conditions)?( (is|are) (true|met))?\s*:?/g, 'any one of these:')
    .replace(/\s+/g, ' ');
  return s.trim();
}

// ------------------------------------------------------------ outcome

const REASONS: [RegExp, string][] = [
  [/account takeover/, 'ACCOUNT_TAKEOVER'],
  [/mule activity|mule/, 'MULE_ACTIVITY'],
  [/social engineering( scam)?/, 'SOCIAL_ENGINEERING_SCAM'],
  [/card testing/, 'CARD_TESTING'],
  [/dormant reactivation/, 'DORMANT_REACTIVATION'],
  [/no fraud reason/, 'NONE'],
];

function outcome(s: string) {
  const dm = /\b(declin(?:e|es|ed|ing)|hold(?:s|ing)?|held|approv(?:e|es|ed|ing))\b/.exec(s);
  let decision: 'APPROVE' | 'HOLD' | 'DECLINE' | null = null;
  if (dm) decision = dm[1].startsWith('declin') ? 'DECLINE' : dm[1].startsWith('approv') ? 'APPROVE' : 'HOLD';
  let reason: string | null = null;
  for (const [re, code] of REASONS) {
    if (re.test(s)) { reason = code; break; }
  }
  const freeze = /\bfreez(e|es|ing)\b[^.]*?\baccount\b|\baccount\b[^.]{0,20}\bfrozen\b/.test(s);
  let stop = false;
  if (/(do not|don't|dont|never|not) (check|evaluate|look at|consider|go on to|move on to|continue to)[^.]*?\b(further|more|other|later|remaining|next) rules?/.test(s) ||
      /\bno (further|more|other) rules\b/.test(s)) stop = true;
  if (/\bkeep (checking|evaluating|going)|\bcontinue (checking|evaluating|with the rest)|carry on checking/.test(s)) stop = false;
  return { decision, reason, freeze, stop };
}

function stripOutcome(s: string): string {
  return s
    .replace(/,?\s*(and )?(then )?(once|when|if) (that|this|it|the rule) (matches|has matched|is matched),?\s*/g, ' , ')
    .replace(/,?\s*(and )?(then )?(do not|don't|dont|never|not) (check|evaluate|look at|consider|go on to|move on to|continue to)[^.,;]*?\b(further|more|other|later|remaining|next) rules?( after (this|it))?/g, ' , ')
    .replace(/,?\s*(and )?(then )?(keep|continue|carry on) (checking|evaluating|going|with)( the rest| on)?( of the rules)?/g, ' , ')
    .replace(/,?\s*(and )?(also )?(then )?freez(e|es|ing) (the|their|this|that) (customer's )?account/g, ' , ')
    .replace(/,?\s*(and )?(then )?(you should |we should |the desk wants you to |please )?(declin(e|es|ed|ing)|hold(s|ing)?|held|approv(e|es|ed|ing))( it| them| this one| this| the (event|payment|transfer|transaction|cash-? ?out|card payment|bill payment))?( for (the )?analysts?( to review)?)?/g, ' , ')
    .replace(/,?\s*(as|with|for|flagged as|marked as|under) (an? )?(account takeover|mule activity|social engineering scam|card testing|dormant reactivation|no fraud reason)( reason)?/g, ' , ')
    .replace(/⟦P\d+⟧/g, (m) => m); // keep
}

/** Pull the condition text out of the sentence(s). */
function conditionText(s: string, t: Toks): string {
  // Remove "(for the analysts)"-style asides that belong to the outcome.
  s = s.replace(P_RE, (m, i) => (/^\s*for (the )?analysts?/.test(t.p[+i]) ? ' ' : m));
  s = stripOutcome(s);
  const sentences = s.split(/(?<!\d)\.(?!\d)/).map((x) => x.trim()).filter(Boolean);
  const keep = sentences.filter((x) => /[a-z]{3,}/.test(x.replace(/\b(and|then|so|that|once|matches|it|this|one|rules?)\b/g, '')));
  let c = keep.join(' , and ');
  const m = /\b(if|when|whenever|where|provided that|in case)\b/.exec(c);
  if (m) c = c.slice(m.index + m[0].length);
  c = c.replace(/^\s*(but|then|only|so)\b/, '');
  return tidy(c);
}

function tidy(c: string): string {
  let prev = '';
  while (prev !== c) {
    prev = c;
    c = c.trim()
      .replace(/^[,;:.\s]+|[,;:.\s]+$/g, '')
      .replace(/^(and|or|then|if|when|whenever|that|also)\b\s*/g, '')
      .replace(/\s*\b(and|or|then|also)$/g, '')
      .replace(/\s*,\s*(,\s*)+/g, ', ')
      .replace(/,\s*(and|or)\s*,/g, ',');
  }
  return c.replace(/\s+/g, ' ');
}

// ------------------------------------------------------------ values

const ENUM_WORDS: [RegExp, string][] = [
  [/^npsb$/, 'NPSB'], [/^beftn$/, 'BEFTN'], [/^rtgs$/, 'RTGS'], [/^internal( transfers?)?$/, 'INTERNAL'],
  [/^online$/, 'ONLINE'], [/^(pos|point of sale|at a point of sale|in person)$/, 'POS'],
  [/^fraud$/, 'FRAUD'], [/^legit(imate)?$/, 'LEGIT'],
  [/^students?$/, 'STUDENT'], [/^salaried$/, 'SALARIED'], [/^business$/, 'BUSINESS'],
  [/^elderly$/, 'ELDERLY'], [/^expat[ _-]?family$/, 'EXPAT_FAMILY'], [/^general$/, 'GENERAL'],
];
const SEGMENTS = new Set(['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL']);
const TYPE_WORDS: [RegExp, string][] = [
  [/\bmfs cash-? ?outs?\b|\bcash-? ?outs?\b/, 'MFS_CASHOUT'],
  [/\bcard payments?\b|\bcard transactions?\b/, 'CARD_TXN'],
  [/\bbill payments?\b/, 'BILL_PAY'],
  [/\bincoming remittances?\b|\bremittances?\b/, 'REMITTANCE_IN'],
  [/\bsalary credits?\b/, 'SALARY_CREDIT'],
  [/\btransfers?\b/, 'TRANSFER'],
  [/\blog-?ins?\b|\blogged in\b|\blog in\b/, 'LOGIN'],
  [/\bsim swaps?\b|\bsim (was |card was )?(swapped|replaced)/, 'SIM_SWAP'],
  [/\bdevice changes?\b|\bchanged (their |the )?device\b|\bmoved (the account )?to a new device\b/, 'DEVICE_CHANGE'],
  [/\bpassword resets?\b|\bpassword was reset\b|\breset (their|the) password\b/, 'PASSWORD_RESET'],
  [/\bbeneficiary adds?\b|\badded (a |as a )?(new )?(payee|beneficiary)\b/, 'BENEFICIARY_ADD'],
  [/\banalyst verdicts?\b/, 'ANALYST_VERDICT'],
];

function scalar(raw: string, t: Toks, hint?: 'number' | 'string'): { ok: boolean; v: any } {
  let x = raw.trim().replace(/^(the|a|an)\s+/, '').replace(/[.,;:]+$/, '').trim();
  const typed = /^(number|integer|string|text|boolean)\s+(.*)$/.exec(x);
  if (typed) {
    const inner = scalar(typed[2], t);
    if (!inner.ok) return inner;
    if (typed[1] === 'string' || typed[1] === 'text') return { ok: true, v: String(inner.v) };
    if (typed[1] === 'boolean') return { ok: true, v: inner.v === true || inner.v === 'true' };
    return { ok: true, v: typeof inner.v === 'number' ? inner.v : Number(inner.v) };
  }
  const q = /^⟦Q(\d+)⟧$/.exec(x);
  if (q) return { ok: true, v: t.q[+q[1]] };
  const n = /^(-?\d+)(\s*(taka|tk|bdt|minutes?|mins?|days?|hours?|times?|percent|%))?$/.exec(x);
  if (n) return { ok: true, v: Number(n[1]) };
  if (/^true$/.test(x)) return { ok: true, v: true };
  if (/^false$/.test(x)) return { ok: true, v: false };
  if (/^null$/.test(x)) return { ok: true, v: null };
  for (const [re, v] of ENUM_WORDS) if (re.test(x)) return { ok: true, v };
  const age = ageBand(x);
  if (age) return { ok: true, v: age };
  for (const [re, v] of TYPE_WORDS) if (re.test(x) && x.split(' ').length <= 3) return { ok: true, v };
  if (/^[A-Za-z0-9_+-]+$/.test(x) && hint === 'string') return { ok: true, v: x.toUpperCase() };
  return { ok: false, v: null };
}

function ageBand(x: string): string | null {
  if (/\b60\s*\+|\b60 or_(more|older)|\b(at least|aged at least) 60\b|\bover 60\b|\b60 and (above|over|older)/.test(x)) return '60+';
  const m = /\b(18|26|36|46)\s*(?:-|to|through|–)\s*(25|35|45|59)\b/.exec(x);
  if (m) return `${m[1]}-${m[2]}`;
  return null;
}

function list(raw: string, t: Toks): any[] | null {
  let x = raw.trim().replace(/^(these|the following|the values?|this)\s*:?\s*/, '').replace(/[.;:]+$/, '');
  // "one of these rails: RTGS, INTERNAL" → drop the label before the colon.
  x = x.replace(/^(?:these |the following )?[a-z' -]{1,30}:\s*(?=\S)/, '');
  if (/\ban empty list\b/.test(x) || x === '') return [];
  const parts = x.split(/\s*,\s*(?:and |or )?|\s+(?:and|or)\s+|\s*\/\s*/).filter((p) => p.trim() !== '');
  const out: any[] = [];
  for (const p of parts) {
    const s = scalar(p, t, 'string');
    if (!s.ok) return null;
    out.push(s.v);
  }
  return out;
}

// ------------------------------------------------------------ fact linking

const KEY_WORDS: [RegExp, Key][] = [
  [/\b(same|this|that|the) card\b|\bcard used\b/, 'card'],
  [/\b(same|this|that|the) device\b|\bdevice used\b/, 'device'],
  [/\b(same|this|that|the) (payee|recipient|beneficiary|counterparty)( account)?\b|\bpayee account\b|\bto (this|that|the) payee\b/, 'payee'],
  [/\b(same|this|that|the|their|its|customer's) account\b|\bfrom (this|that|the) account\b/, 'account'],
  [/\b(same|this|that|the) customer\b|\bcustomer\b|\bthey\b|\btheir\b|\bthem\b/, 'customer'],
];

function featureAttrs(x: string) {
  const types = new Set<string>();
  let y = x;
  if (/\boutgoing payments?\b/.test(y)) OUT_TYPES.forEach((k) => types.add(k));
  y = y.replace(/\boutgoing payments?\b/g, ' ');
  for (const [re, ty] of TYPE_WORDS) {
    if (re.test(y)) { types.add(ty); y = y.replace(new RegExp(re.source, 'g'), ' '); }
  }
  // "failed to log in" / "logged in successfully"
  if (/\bfail(ed|ing|s)? (to )?log ?in|\bfailed (login|log-in|log in)s?|\blog ?in (attempts? )?(that )?fail/.test(x)) types.add('LOGIN');

  let window: number | undefined;
  const wm = /\b(?:in|during|over|across|for)? ?(?:the )?(?:last |past |previous |preceding )?(\d+) minutes? (?:before|preceding|prior to|leading up to|up to)\b/.exec(x) ||
    /\b(?:in|during|over) the (?:last|past|previous|preceding) (\d+) minutes?\b/.exec(x);
  if (wm) window = Number(wm[1]);

  let inc: boolean | undefined;
  if (/\b(including|counting|count|includes|include) (this|the current)( one| event| transfer| payment| cash-? ?out| card payment| bill payment)?\b|\bthis (one|event|transfer|payment|cash-? ?out) (included|counts|too|as well|itself)\b|\bplus this one\b|\btogether with this one\b|\bthis one included\b/.test(x)) inc = true;
  if (/\b(not counting|excluding|apart from|other than|besides|without counting) (this|the current)\b|\bthis one (is )?not (counted|included)\b/.test(x)) inc = false;

  let filter: Filter | undefined;
  if (/\bfail(ed|ing|s|ure)?\b|\bunsuccessful\b|\bdid not (work|succeed)\b|\bwrong password\b/.test(x)) filter = 'failed';
  else if (/\bsuccessful(ly)?\b|\bsucceeded\b|\bworked\b/.test(x) && types.has('LOGIN')) filter = 'success';
  if (/\b10000\b/.test(x) && (types.has('TRANSFER') || types.has('MFS_CASHOUT')) && /\bdevice\b/.test(x)) filter = 'big';
  if (/\b100\b/.test(x) && types.has('CARD_TXN') && !window) {/* window required */}
  if (/\b100\b/.test(x) && types.has('CARD_TXN') && /\b(small|100 (taka )?or_less|at most 100|no more than 100|100 taka or_less)\b/.test(x)) filter = 'small';
  if (/\b(never paid|not paid before|new payees?|payees? (they|the customer|this customer) (had|has|have) never paid|first[- ]time payees?|never (sent|paid) (money )?to)\b/.test(x) && types.has('TRANSFER')) filter = 'newpayee';

  let agg: Agg | undefined;
  let target: Key | 'agent' | undefined;
  const dm = /\b(different|distinct|unique|separate)\s+(mfs\s+)?(agents?|accounts?|senders?|payers?|sending accounts?|customers?|people|persons?|users?|devices?)/.exec(x);
  if (dm) {
    agg = 'distinct';
    const w = dm[3];
    target = /agent/.test(w) ? 'agent' : /device/.test(w) ? 'device' : /customer|people|person|user/.test(w) ? 'customer' : 'account';
  } else if (/\b(largest|biggest|highest|maximum|max|single largest|greatest)\b/.test(x)) agg = 'max';
  else if (/\b(total|sum|summed|altogether|in total|combined|added up|add up)\b/.test(x)) agg = 'sum';
  else if (/\bmemo\b|\bnote\b|\bmethod\b|\bhow (the|their) password was reset\b|\bnew device\b|\bdevice (they|the customer|it) (moved|switched|changed) to\b/.test(x) && /\b(latest|last|most recent|previous)\b/.test(x)) agg = 'last';
  else if (!window && /\bminutes?\b/.test(x) && /\b(ago|since|passed|elapsed|have gone by|went by)\b/.test(x)) agg = 'since';
  // "the customer's latest SIM swap is missing or null" (no minutes said)
  else if (!window && types.size && /\b(latest|last|most recent)\b/.test(x) && /\bmissing_or_null\b|\bmissing or null\b/.test(x)) agg = 'since';
  else if (window !== undefined) agg = 'count';

  // Key: drop the event-kind and distinct-target words first.
  let kx = x.replace(/\bdevice changes?\b|\bnew device\b/g, ' ');
  if (dm) kx = kx.replace(dm[0], ' ');
  let key: Key | undefined;
  for (const [re, k] of KEY_WORDS) if (re.test(kx)) { key = k; break; }

  let field: string | undefined;
  if (agg === 'last') field = /\bmemo\b|\bnote\b/.test(x) ? 'memo' : /\bmethod\b|password/.test(x) ? 'method' : 'new_device_id';

  return { types, window, inc, filter, agg, target, key, field };
}

function sameSet(a: Set<string>, b: string[]) {
  return a.size === b.length && b.every((x) => a.has(x));
}

/** Link a leaf's subject to a feature keyword, or null if it is not a feature phrase. */
function linkFeature(x: string): { fact: string } | null {
  const a = featureAttrs(x);
  if (!a.agg) return null;
  let cands: FeatureDef[] = FEATURES.filter((f) => f.agg === a.agg);
  if (a.agg === 'last') cands = cands.filter((f) => f.field === a.field);
  if (a.agg === 'distinct') cands = cands.filter((f) => f.target === a.target);
  if (a.window !== undefined) cands = cands.filter((f) => f.w === a.window);
  else cands = cands.filter((f) => f.w === undefined);
  if (a.types.size) {
    const exact = cands.filter((f) => sameSet(a.types, f.types));
    cands = exact;
  }
  const f1 = cands.filter((f) => (f.filter ?? undefined) === a.filter);
  if (f1.length) cands = f1;
  else if (a.filter === undefined) cands = cands.filter((f) => !f.filter);
  if (a.key && cands.length > 1) {
    const k = cands.filter((f) => f.key === a.key);
    if (k.length) cands = k;
  }
  if (cands.length > 1) {
    const want = a.inc ?? false;
    const i = cands.filter((f) => !!f.inc === want);
    if (i.length) cands = i;
  }
  if (cands.length === 0) return { fact: `unknown:${x}` };
  return { fact: cands[0].k };
}

/** Link the subject of a leaf (any non-feature keyword). */
function linkField(x: string): string | null {
  const has = (re: RegExp) => re.test(x);
  if (has(/\b(score|rating|trust|reputation|risk level|level)\b/)) return null;
  if (has(/\bbeneficiar|\b(added|saved) (this|the|that) payee\b/) && has(/\bminutes?\b/)) return 'counterparty.mins_since_beneficiary_add';
  if (has(/\bconfirmed\b|\bfraudster\b|\bknown fraud/)) return 'counterparty.confirmed_fraud';
  if (has(/\bdays?\b/) && has(/\bfirst (paid|sent|payment)|\bpaid (this|the) payee\b|\bfirst_seen\b|\bknown (this|the) payee\b/)) return 'counterparty.first_seen_days';
  if (has(/\bpercent|%|percentage/) && has(/\baverage|monthly/)) return 'txn.amount_pct_of_monthly_avg';
  if (has(/\b(average|usual|typical) monthly (outgoing|out|spend|spending)|\bmonthly average\b|\bavg_monthly_out\b/)) return 'event.customer.avg_monthly_out';
  if (has(/\bhour\b|\bo'clock\b|\bclock\b/)) return 'txn.hour';
  if (has(/\bbalance\b|\bcould still spend\b|\bcan still spend\b|\bavailable (to spend|funds|money)\b|\bspendable\b/)) return 'account.balance';
  if (has(/\bsegment\b/)) return 'event.customer.segment';
  if (has(/\bage band\b|\bage group\b|\baged\b|\byears old\b|\bage is\b/)) return 'event.customer.age_band';
  if (has(/\baccount (was )?opened\b|\baccount age\b|\baccount is \S+ days old\b|\bdays since .*opened\b|\bage of the account\b|\baccount has existed\b|\bopened\b/)) return 'event.customer.account_age_days';
  if (has(/\blast active\b|\binactive\b|\bdormant\b|\bdays since .*(last|active)|\bsince (they were|the customer was) last\b|\blast (used|activity|seen)\b/)) return 'event.customer.last_active_days';
  if (has(/\b(beneficiary|saved payee)'?s? (account|bank|name)\b|\b(account|bank|name) saved as a payee\b/)) return x.includes('bank') ? 'event.beneficiary.bank' : x.includes('name') ? 'event.beneficiary.name' : 'event.beneficiary.account_id';
  if (has(/\bpayee'?s? bank\b|\bbank of the payee\b|\brecipient'?s? bank\b|\bcounterparty'?s? bank\b|\bpayee is at\b|\bpayee banks with\b/)) return 'event.counterparty.bank';
  if (has(/\bpayee'?s? name\b|\bname of the payee\b|\brecipient'?s? name\b|\bpayee is named\b|\bpayee'?s? called\b/)) return 'event.counterparty.name';
  if (has(/\bpayee'?s? account\b|\brecipient'?s? account\b|\bcounterparty account\b|\baccount (of the payee|being paid)\b|\bsent to (the )?account\b/)) return 'event.counterparty.account_id';
  if (has(/\bfirst seen\b|\bdate .* first paid\b/)) return 'event.counterparty.first_seen';
  if (has(/\bbeneficiary'?s? (account|bank|name)\b/)) return x.includes('bank') ? 'event.beneficiary.bank' : x.includes('name') ? 'event.beneficiary.name' : 'event.beneficiary.account_id';
  if (has(/\bmerchant\b.*\bcountry\b|\bcountry\b.*\bmerchant\b|\bmerchant is (based|located) in\b/)) return 'event.merchant.country';
  if (has(/\bmerchant\b.*\b(category|type|kind|sells|selling|business)\b|\b(category|kind|type)\b.*\bmerchant\b/)) return 'event.merchant.category';
  if (has(/\bmerchant\b/)) return 'event.merchant.id';
  if (has(/\bbill(er)?'?s? category\b|\bkind of bill\b|\btype of bill\b|\bbiller\b|\bbill category\b/)) return 'event.biller_category';
  if (has(/\bentry mode\b|\bhow the card was used\b|\bonline\b|\bpoint of sale\b|\bin person\b|\bcard[- ]present\b/)) return 'event.entry_mode';
  if (has(/\bsalary\b|\bpayroll\b|\bemployer\b/) && has(/\bfrom\b|\bpaid by\b|\bsource\b/)) return 'event.source';
  if (has(/\bsource country\b|\bcame from\b|\bsent from abroad\b|\bfrom (the )?country\b|\bremittance.*from\b/)) return 'event.source_country';
  if (has(/\bsalary (was )?paid by\b|\bsource of the salary\b|\bemployer\b|\bsalary source\b|\bwho paid the salary\b/)) return 'event.source';
  if (has(/\bref(erence)? seq|\bref_seq\b|\bseq\b/)) return 'event.ref_seq';
  if (has(/\bverdict\b/)) return 'event.verdict';
  if (has(/\bold device\b|\bprevious device\b|\bdevice before\b/)) return 'event.old_device_id';
  if (has(/\bnew device\b|\bdevice after\b/)) return 'event.new_device_id';
  if (has(/\b(reset )?method\b|\bpassword was reset (by|via|through)\b|\bhow (the|their) password was reset\b/)) return 'event.method';
  if (has(/\blog ?in (worked|succeeded|was successful|failed)|\bsuccess\b/)) return 'event.success';
  if (has(/\bagent\b/)) return 'event.agent_id';
  if (has(/\bcard (used|id|number)\b|\bthe card is\b|\bcard\b/)) return 'event.card_id';
  if (has(/\bmemo\b|\bnote\b|\bmessage\b|\btext (the customer|they) wrote\b|\breference text\b|\bdescription\b/)) return 'event.memo';
  if (has(/\brail\b|\bsent (by|over|via|through|on|using)\b|\bvia\b|\bover (npsb|beftn|rtgs)\b|\bnpsb\b|\bbeftn\b|\brtgs\b|\binternal\b/)) return 'event.rail';
  if (has(/\bdevice\b/)) return 'event.device_id';
  if (has(/\b(home|usual|registered) (city|district|town|geo|area|place|location)\b/) && has(/\bis\b|⟦Q/) && !has(/\bmade\b|\bhappen|\bfrom\b|\bin (the|their)\b/)) return 'event.customer.home_geo';
  if (has(/\b(home|usual) (city|district|town|geo|area|place|location)\b/)) return 'txn.geo_is_home';
  if (has(/\bgeo\b|\blocation\b|\bplace\b|\bcity\b|\bdistrict\b|\bmade (from|in|at)\b|\bwhere (it|the event|this) (was|is) made\b|\bfrom ⟦Q/)) return 'event.geo';
  if (has(/\bcustomer'?s? id\b|\bcustomer id\b|\bcustomer is ⟦Q/)) return 'event.customer.id';
  if (has(/\baccount id\b|\bown account\b|\baccount is ⟦Q|\bfrom account\b/)) return 'event.account_id';
  if (has(/\bamount\b|\btaka\b|\bfor \d+\b|\bvalue of (the|this)\b|\bsize of (the|this)\b/)) return 'event.amount';
  if (has(/\b(event|it|this|the payment|the transaction)( type)? is (a|an|one of)\b|\btype\b|\bkind of event\b/)) return 'event.type';
  return null;
}

// ------------------------------------------------------------ leaves

interface Leaf { cond: Cond; known: boolean }

const NUM = '(-?\\d+)';
const UNIT = '(?:\\s*(?:taka|tk|bdt|minutes?|mins?|days?|hours?|times?|percent|%|ago|failed|outgoing|payments?|transfers?|logins?))*';

function opAndValue(x: string, t: Toks): { op: string; value: any; rest: string } | null {
  let m: RegExpExecArray | null;
  // contains_any
  if ((m = /\b(contains?|containing|includes?|including|mentions?|has) any (of )?(these|the following|of the words|words|phrases|terms)?,?\s*(ignoring (?:upper and lower )?case|case-insensitively|regardless of case)?,?\s*:?\s*(.*)$/.exec(x))) {
    const l = list(m[5].replace(/,?\s*(ignoring (upper and lower )?case|case-insensitively|regardless of case)/, ''), t);
    if (l) return { op: 'contains_any', value: l, rest: x.slice(0, m.index) };
  }
  if ((m = /\b(contains?|containing|mentions?) (an empty list|any of an empty list)\b/.exec(x))) return { op: 'contains_any', value: [], rest: x.slice(0, m.index) };
  // is_missing
  if ((m = /\b(is|are|was) (missing_or_null|missing or null|null or missing|missing|absent|not (given|provided|set|present)|empty or missing)\b|\bhas no value\b|\bis not there\b/.exec(x))) {
    return { op: 'is_missing', value: null, rest: x.slice(0, m.index) };
  }
  // not_in / in
  if ((m = /\b(is|are|was) (none of|not one of|not any of|not among)( these| the following)?\s*:?\s*(.*)$/.exec(x)) || (m = /\b(none of)( these| the following)?\s*:?\s*(.*)$/.exec(x))) {
    const tail = m[4] ?? m[3];
    const l = list(tail, t);
    if (l) return { op: 'not_in', value: l, rest: x.slice(0, m.index) };
  }
  if ((m = /\b(is|are|was|be) (one of|any of|among)( these| the following)?\s*:?\s*(.*)$/.exec(x)) || (m = /\bone of( these| the following)?\s*:?\s*(.*)$/.exec(x))) {
    const tail = m[4] ?? m[2];
    const l = list(tail, t);
    if (l) return { op: 'in', value: l, rest: x.slice(0, m.index) };
  }
  // neq
  if ((m = /\b(is|was) (not equal to|something other than|anything other than|different from|other than)\s+(.*)$/.exec(x)) || (m = /\bdoes not equal\s+(.*)$/.exec(x))) {
    const s = scalar(m[3] ?? m[1], t, 'string');
    if (s.ok) return { op: 'neq', value: s.v, rest: x.slice(0, m.index) };
  }
  // numeric comparisons
  const tries: [RegExp, string][] = [
    [new RegExp(`\\b(?:at least|no (?:less|fewer) than|not (?:less|fewer) than|a minimum of|minimum of)\\s+${NUM}`), 'gte'],
    [new RegExp(`\\b(?:at most|no more than|not more than|a maximum of|maximum of)\\s+${NUM}`), 'lte'],
    [new RegExp(`${NUM}${UNIT}\\s+or_(?:more|greater|higher|older|longer|later)`), 'gte'],
    [new RegExp(`${NUM}${UNIT}\\s+or_(?:less|fewer|lower|younger|earlier)`), 'lte'],
    [new RegExp(`\\b(?<!\\b(?:no|not) )(?:more|greater|higher|larger|bigger|longer|later) than\\s+${NUM}`), 'gt'],
    [new RegExp(`\\b(?<!\\b(?:no|not) )(?:less|fewer|lower|smaller|shorter|earlier) than\\s+${NUM}`), 'lt'],
  ];
  const hits: { idx: number; op: string; v: number; len: number }[] = [];
  for (const [re, op] of tries) {
    const g = new RegExp(re.source, 'g');
    let mm: RegExpExecArray | null;
    while ((mm = g.exec(x))) hits.push({ idx: mm.index, op, v: Number(mm[1]), len: mm[0].length });
  }
  // Prefer a comparison that isn't the window or a feature's own filter threshold.
  const real = hits.filter((h) => !new RegExp(`^\\s*minutes? (before|preceding|prior)`).test(x.slice(h.idx + h.len)));
  const filtered = real.filter((h) => !(h.v === 10000 && /device/.test(x) && real.length > 1) && !(h.v === 100 && /card/.test(x) && real.length > 1));
  const pick = (filtered.length ? filtered : real).sort((a, b) => b.idx - a.idx)[0];
  if (pick) {
    const typed = new RegExp(`\\b(number|string)\\s+${pick.v}\\b`).exec(x);
    return { op: pick.op, value: typed && typed[1] === 'string' ? String(pick.v) : pick.v, rest: x.slice(0, pick.idx) + ' ' + x.slice(pick.idx + pick.len) };
  }
  // "was done by the method "X"", "was reset through "X""
  if ((m = /\b(?:is|was|were|came|comes|come)\s+(?:(?:done|made|reset|performed|paid|sent|received|wired|transferred)\s+)?(?:by|via|through|using|with|from)(?:\s+the)?(?:\s+method)?\s+(⟦Q\d+⟧)\s*$/.exec(x))) {
    const s = scalar(m[1], t, 'string');
    if (s.ok) return { op: 'eq', value: s.v, rest: x.slice(0, m.index) };
  }
  // equality
  if ((m = /\b(?:is|was|are|equals|is equal to|equal to|is exactly|exactly|is set to|=)\s+((?:the )?(?:number|string|integer|text) ⟦Q\d+⟧|(?:the )?(?:number|string|integer) -?\d+|⟦Q\d+⟧|\d+\s*-\s*\d+|\d+\s*\+|-?\d+(?:\s*(?:taka|minutes?|days?|percent|%))?|true|false|null|[a-z_+-]+(?: [a-z_+-]+)?)\s*$/.exec(x))) {
    const s = scalar(m[1], t, 'string');
    if (s.ok) return { op: 'eq', value: s.v, rest: x.slice(0, m.index) };
  }
  if ((m = /\b(?:is|was|equals|is equal to)\s+(⟦Q\d+⟧|-?\d+|true|false|null)\b/.exec(x))) {
    const s = scalar(m[1], t);
    if (s.ok) return { op: 'eq', value: s.v, rest: x.slice(0, m.index) + ' ' + x.slice(m.index + m[0].length) };
  }
  return null;
}

/** Natural phrasings with no explicit operator ("elderly customers", "sent by RTGS", "a new payee"). */
function naturalLeaf(x: string, t: Toks): Leaf | null {
  const neg = /\b(not|never)\b/.test(x);
  if (/\b(total|sum|number of|largest|biggest|highest)\b/.test(x)) return null;
  if (/\b(never (been )?(paid|sent)|not (been )?paid (them|this payee|before)|new payee|payee is new|first[- ]time payee|have not paid|has not paid|had not paid|haven't paid|first time (paying|sending)|no previous payment)/.test(x)) {
    return { cond: { fact: 'counterparty.is_new', op: 'eq', value: true }, known: true };
  }
  if (/\b(already|previously|have|has) (been )?(paid|sent money to)\b.*\bbefore\b|\bknown payee\b|\bpaid (this payee|them) before\b/.test(x)) {
    return { cond: { fact: 'counterparty.is_new', op: 'eq', value: false }, known: true };
  }
  if (/\b(confirmed|known) (as )?(a )?fraudster\b|\bconfirmed (as )?fraud(ulent)?\b|\banalysts have confirmed\b/.test(x)) {
    return { cond: { fact: 'counterparty.confirmed_fraud', op: 'eq', value: !/\bnot\b/.test(x) }, known: true };
  }
  if (/\b(home|usual|own) (city|district|town|area|place)\b/.test(x)) {
    const away = /\b(away from|outside|not in|not from|somewhere other than|other than|elsewhere than)\b|\bnot (made|done|sent|paid|happening|happen) (in|from)\b/.test(x);
    return { cond: { fact: 'txn.geo_is_home', op: 'eq', value: !away }, known: true };
  }
  // Enumerations said in plain words.
  const seg = /\b(student|salaried|business|elderly|expat[ -]family|general)\b/.exec(x);
  if (seg && /\bcustomers?\b|\bsegment\b/.test(x)) {
    return { cond: { fact: 'event.customer.segment', op: neg ? 'neq' : 'eq', value: seg[1].toUpperCase().replace(/[ -]/, '_') }, known: true };
  }
  if (/\baged?\b|\byears old\b|\bage band\b/.test(x)) {
    const a = ageBand(x);
    if (a) return { cond: { fact: 'event.customer.age_band', op: neg ? 'neq' : 'eq', value: a }, known: true };
  }
  const rail = /\b(npsb|beftn|rtgs)\b/.exec(x) || (/\binternal\b/.test(x) ? ['internal', 'internal'] : null);
  if (rail && /\b(sent|rail|by|over|via|through|on|using|transfer)\b/.test(x)) {
    return { cond: { fact: 'event.rail', op: neg ? 'neq' : 'eq', value: rail[1].toUpperCase() }, known: true };
  }
  if (/\bonline\b/.test(x)) return { cond: { fact: 'event.entry_mode', op: neg ? 'neq' : 'eq', value: 'ONLINE' }, known: true };
  if (/\bpoint of sale\b|\bin person\b|\bpos\b/.test(x)) return { cond: { fact: 'event.entry_mode', op: neg ? 'neq' : 'eq', value: 'POS' }, known: true };
  // "it is a card payment"
  const tm = /\b(?:it|this|the event|the payment|the transaction) is (?:a|an)\s+(.*)$/.exec(x);
  if (tm) {
    for (const [re, v] of TYPE_WORDS) if (re.test(tm[1])) return { cond: { fact: 'event.type', op: neg ? 'neq' : 'eq', value: v }, known: true };
  }
  // Boolean facts said with true/false
  return null;
}

function parseLeaf(raw: string, t: Toks): Leaf | null {
  const x = tidy(expandP(raw, t).replace(/\s+/g, ' '));
  const ov = opAndValue(x, t);
  if (ov) {
    let subj = ov.rest;
    // Booleans compared with numbers / strings keep the named type.
    const benef = /\bbeneficiar|\b(added|saved) (this|the|that) payee\b/.test(x) && /\bminutes?\b/.test(x);
    const feat = benef ? null : linkFeature(x);
    let fact: string | null = benef ? 'counterparty.mins_since_beneficiary_add' : feat ? feat.fact : null;
    const windowSaid = /\b\d+ minutes? (before|preceding|prior to)\b/.test(x);
    if (!fact || (fact.startsWith('unknown:') && !windowSaid)) {
      const f2 = linkField(subj) ?? linkField(x);
      if (f2) fact = f2;
    }
    // "whether the payee is new equals the number 1"
    if (/\bwhether\b|\bis new\b/.test(subj) && /\bpayee\b/.test(subj) && /\bnew\b/.test(subj)) fact = 'counterparty.is_new';
    if (/\bwhether\b/.test(subj) && /\bhome|usual\b/.test(subj)) fact = 'txn.geo_is_home';
    if (/\bwhether\b/.test(subj) && /\bconfirmed|fraudster\b/.test(subj)) fact = 'counterparty.confirmed_fraud';
    if (fact === 'txn.geo_is_home' && typeof ov.value === 'string' && !/\bwhether\b/.test(subj)) fact = 'event.customer.home_geo';
    // "the place of this payment is the customer's usual city or district is false": a boolean is never a place.
    if (fact === 'event.customer.home_geo' && typeof ov.value === 'boolean') fact = 'txn.geo_is_home';
    // The only percentage in the keyword table is the amount as a percentage of the monthly average.
    if (/\bpercent(age)?\b|%/.test(x) && (fact === 'event.amount' || fact === 'event.customer.avg_monthly_out')) fact = 'txn.amount_pct_of_monthly_avg';
    if (fact === 'event.customer.age_band' && typeof ov.value === 'number' && ov.op === 'gte' && ov.value === 60) {
      return { cond: { fact, op: 'eq', value: '60+' }, known: true };
    }
    if ((!fact || fact.startsWith('unknown:')) && typeof ov.value === 'string' && SEGMENTS.has(ov.value) && /\b(customer|client|account holder|user)\b/.test(subj)) fact = 'event.customer.segment';
    if (!fact) return { cond: { fact: `unknown:${x}`, op: ov.op, value: ov.value }, known: false };
    const known = !fact.startsWith('unknown:');
    return { cond: { fact, op: ov.op, value: ov.value }, known };
  }
  const nat = naturalLeaf(x, t);
  if (nat) return nat;
  return null;
}

// ------------------------------------------------------------ structure

const NOT_RE = /^(?:it is not the case that|it's not the case that|it is not true that|it isn't the case that|it is not so that)\s+/;
const ALL_RE = /^(?:all of these|all of the following|both of these|every one of these|each of these)\s*:?\s*/;
const ANY_RE = /^(?:any one of these|any of these|at least one of these|one of these|either of these)\s*:?\s*/;

interface Piece { text: string; sep: string } // sep: separator *before* this piece

function rawSplit(s: string): Piece[] {
  const out: Piece[] = [];
  const re = /\s*,\s*(?:and|or)\s+|\s*;\s*(?:and|or)?\s*|\s*,\s*|\s+(?:and|or)\s+/g;
  let last = 0;
  let sep = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    out.push({ text: s.slice(last, m.index), sep });
    sep = m[0].includes('or') && /\bor\b/.test(m[0]) ? 'or' : m[0].includes('and') ? 'and' : ',';
    last = m.index + m[0].length;
  }
  out.push({ text: s.slice(last), sep });
  return out.filter((p) => p.text.trim() !== '');
}

const looksLike = (s: string, t: Toks) =>
  NOT_RE.test(s) || ALL_RE.test(s) || ANY_RE.test(s) || /^(both|either)\b/.test(s) ||
  /all of an empty list|any one of an empty list|one of an empty list of conditions/.test(s) ||
  parseLeaf(s, t) !== null;

/** Group raw pieces into top-level items, respecting both/either/not/colon groups. */
function items(s: string, t: Toks): { parts: string[]; conn: 'and' | 'or' | null } {
  s = s.replace(/,\s*((?:this|the current) (?:one|transfer|event|payment|cash-?out|transaction)(?: is)? (?:included|counted|too|as well)|including this (?:one|transfer|event|payment|cash-?out|transaction)|(?:not )?counting this (?:one|transfer|event|payment|cash-?out|transaction)(?: too)?|this one not (?:included|counted))\s*,/g, ' ($1)');
  const raw = rawSplit(s);
  const parts: string[] = [];
  const seps: string[] = [];
  let i = 0;
  const join = (a: string, sep: string, b: string) => `${a}${sep === ',' ? ', ' : ` ${sep} `}${b}`;
  while (i < raw.length) {
    let cur = raw[i].text.trim();
    const sepBefore = raw[i].sep;
    i++;
    const head = cur.replace(NOT_RE, '');
    if (ALL_RE.test(head) || ANY_RE.test(head)) {
      // Spoken list runs to the end.
      while (i < raw.length) { cur = join(cur, raw[i].sep, raw[i].text); i++; }
    } else if (/^both\b/.test(head)) {
      // both X and Y: take pieces until one "and" piece that looks like a condition has been consumed.
      let gotAnd = false;
      while (i < raw.length && (!gotAnd || !looksLike(raw[i].text, t))) {
        if (raw[i].sep === 'and' && looksLike(raw[i].text, t)) gotAnd = true;
        cur = join(cur, raw[i].sep, raw[i].text);
        i++;
        if (gotAnd) {
          // "both X and either Y or Z": the either-group runs on through its "or" pieces.
          if (/^either\b/.test(raw[i - 1].text.trim())) {
            while (i < raw.length && raw[i].sep === 'or') { cur = join(cur, raw[i].sep, raw[i].text); i++; }
          }
          break;
        }
      }
    } else if (/^either\b/.test(head)) {
      let gotOr = false;
      let openBoth = false; // "either both A and B, or both C and D": a both-group after "or" keeps its "and" piece
      while (i < raw.length) {
        const p = raw[i];
        if (gotOr && p.sep === 'and' && looksLike(p.text, t) && !openBoth) break;
        if (p.sep === 'and' && openBoth && looksLike(p.text, t)) openBoth = false;
        else if (p.sep === 'or') openBoth = /^both\b/.test(p.text.trim());
        if (gotOr && p.sep === ',' && looksLike(p.text, t) && !raw.slice(i + 1).some((q) => q.sep === 'or')) break;
        if (p.sep === 'or') gotOr = true;
        cur = join(cur, p.sep, p.text);
        i++;
      }
    } else if (parts.length && /\b(one of|none of|any of)\b/.test(parts[parts.length - 1]) && !looksLike(cur, t) && list(cur, t) !== null) {
      parts[parts.length - 1] = join(parts[parts.length - 1], sepBefore, cur);
      continue;
    } else {
      // Glue fragments that are not conditions on their own (e.g. "the number of transfers").
      while (i < raw.length && !looksLike(cur, t)) { cur = join(cur, raw[i].sep, raw[i].text); i++; }
    }
    if (parts.length && !looksLike(cur, t)) {
      parts[parts.length - 1] = join(parts[parts.length - 1], sepBefore, cur);
      continue;
    }
    parts.push(cur);
    seps.push(sepBefore);
  }
  const conns = seps.slice(1).filter((x) => x === 'and' || x === 'or');
  const conn = conns.includes('or') && !conns.includes('and') ? 'or' : conns.length ? 'and' : null;
  return { parts, conn: parts.length > 1 ? (conn ?? 'and') : null };
}

function parseCond(s: string, t: Toks, unknown: string[], depth = 0): Cond {
  s = tidy(s);
  if (depth > 12) throw new Error('too deep');
  if (/^all of an empty list of conditions\b/.test(s)) return { all: [] };
  if (/^(any one|any|one) of an empty list of conditions\b/.test(s)) return { any: [] };

  if (NOT_RE.test(s)) {
    const rest = s.replace(NOT_RE, '');
    const it = items(rest, t);
    // "it is not the case that" is said once over the group it covers.
    if (it.parts.length <= 1 || /^(both|either)\b/.test(rest) || ALL_RE.test(rest) || ANY_RE.test(rest)) {
      return { not: parseCond(rest, t, unknown, depth + 1) };
    }
  }
  if (ALL_RE.test(s)) return { all: items(s.replace(ALL_RE, ''), t).parts.map((p) => parseCond(p, t, unknown, depth + 1)) };
  if (ANY_RE.test(s)) return { any: items(s.replace(ANY_RE, ''), t).parts.map((p) => parseCond(p, t, unknown, depth + 1)) };

  const it = items(s, t);
  if (it.parts.length > 1) {
    const kids = it.parts.map((p) => parseCond(p, t, unknown, depth + 1));
    return it.conn === 'or' ? { any: kids } : { all: kids };
  }
  if (/^both\b/.test(s)) {
    const inner = items(s.replace(/^both\s+/, ''), t);
    return { all: inner.parts.map((p) => parseCond(p, t, unknown, depth + 1)) };
  }
  if (/^either\b/.test(s)) {
    const inner = items(s.replace(/^either\s+/, ''), t);
    return { any: inner.parts.map((p) => parseCond(p, t, unknown, depth + 1)) };
  }
  const leaf = parseLeaf(s, t);
  if (!leaf) {
    unknown.push(s);
    return { fact: `unknown:${s}`, op: 'eq', value: true };
  }
  if (!leaf.known) unknown.push(s);
  return leaf.cond;
}

export function parseRuleText(text: string): ParsedRule {
  const { s: prot, t } = protect(text);
  const s = normalise(prot);
  const o = outcome(s.replace(/⟦Q\d+⟧/g, ' ').replace(P_RE, (m, i) => ` ${t.p[+i]} `));
  if (!o.decision) throw new Error('no decision');
  const ctext = conditionText(s, t);
  const unknown: string[] = [];
  const when = ctext ? parseCond(ctext, t, unknown) : { all: [] };
  return {
    when,
    then: { decision: o.decision, reason: o.reason ?? 'NONE', freeze: o.decision === 'DECLINE' && o.freeze },
    stop: o.stop,
    unknown,
  };
}
