// A RULES_UPDATE whose rules need the LLM (slow compile) must still apply to the next seq.
// Needs LLM keys: FORCE_MEMORY=1 npx tsx --env-file=.env.local test/race_rules_update.ts
// Expect: seq2 ACK, seq3 DECLINE MULE_ACTIVITY.
import { handleDecide } from '../src/handler';
import { parseRuleText } from '../src/parser';
const T = '2026-12-10T22:00:00+06:00';
const S = 'S-RACE-' + Date.now();
const RULE = 'Whenever a payment of 500 Taka or more shows up, the desk wants it declined as mule activity; stop there.';
const SLOW = 'If the moon phase on the customer\'s horoscope is "full", hold it as mule activity and keep checking the rest.';
console.log('parser unknown:', parseRuleText(SLOW).unknown);
const cust = { id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 500, last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Dhaka' };
const go = (b: any) => { const t = Date.now(); return handleDecide(JSON.stringify(b)).then((r) => ({ ms: Date.now() - t, status: r.status, body: r.body })); };
(async () => {
  await go({ session_id: S, seq: 1, type: 'SESSION_START', ts: T, received_at: T, config: { night_start: T, night_end: '2026-12-11T06:00:00+06:00', hold_capacity_per_hour: 5, gap_timeout_ms: 200, accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 100000 }], rules: { version: 'v1', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] } } });
  const p2 = go({ session_id: S, seq: 2, type: 'RULES_UPDATE', ts: T, received_at: T, rules: { version: 'v2', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [{ id: 'R-1', priority: 1, enabled: true, text: RULE }, { id: 'R-2', priority: 2, enabled: true, text: SLOW }] } });
  await new Promise((r) => setTimeout(r, 40));
  const p3 = go({ session_id: S, seq: 3, type: 'TRANSFER', ts: T, received_at: T, account_id: 'A-1', customer: cust, amount: 1000, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka', counterparty: { account_id: 'X-1', bank: 'B', name: 'N', first_seen: null }, memo: null });
  const [r2, r3] = await Promise.all([p2, p3]);
  console.log('seq2', r2.ms, 'ms', r2.status, JSON.stringify(r2.body).slice(0, 80));
  console.log('seq3', r3.ms, 'ms', r3.status, JSON.stringify(r3.body).slice(0, 120));
})();
