# Graded behaviour checklist

PS = Problem Statement, RL = Rule Language. Each graded field of each response is one check (PS §11): HTTP status / error code, `decision`, `reason_codes`, `matched_rules`, `actions`, `balance_after`, and each value in `facts`. The spec does not say which dimension owns which check; the grouping below is our best guess. **[AMB]** marks an ambiguity (see the last section). Test nights live in `test/cases/` (run: `npx tsx test/run.ts`).

## 1. Facts & features (18)
- [ ] `facts` = every built-in fact and `f.*` feature read by any **enabled** rule of the live ruleset, `null` when missing; no `event.*`, no disabled rules' facts, no unread features (PS §8.2). Includes facts of rules after a stop rule (PS §8.2 "an enabled rule ... reads"). — 07, 08
- [ ] Responses that did not reach the rule engine (money in, ACCOUNT_FROZEN, INSUFFICIENT_FUNDS, non-money) may omit `facts` or send `{}` (PS §8.2). — 02, 04
- [ ] History = every valid, non-duplicate, processed event of the night, in seq order, whatever its decision (declined, frozen, insufficient-funds events count) (RL §1.6.1). — 03, 05, 09, 10
- [ ] A feature sees events from before the RULES_UPDATE that introduced it (RL §1.6.2). — 02
- [ ] Key match: past event counts only with the same key value; current event without the key → feature missing (null); past event without the key never counts (RL §1.6.3). — 05 (senders/card features on other types → null)
- [ ] Window `[t−W, t]`, both ends included; "since" = whole minutes rounded down (RL §1.6.4). — 03 seq 8 (exactly 15 min), 05 seq 5/13 (exactly 10/15 min), 05 seq 8 (6 m 30 s → 6)
- [ ] "Current event does not count" vs "also counts if it qualifies" (`f.agents_90m`, `f.cp_senders_30m`, `f.senders_15m`, `f.senders_to_cp_60m`, `f.card_max_120m`, `f.out_sum_30m_inc`); a current event of another type does not qualify (RL §2). — 05
- [ ] Distinct counts (`agents`, `senders`, `payers`, `devices`, `dev_people`): different values, values of different types differ (RL §2). — 05
- [ ] Zero vs missing: counts/sums → 0 when none; `max`, `mins_since_*`, `last_*`, `new_device` → missing (null) when none (RL §2). — 05
- [ ] Sums skip events without `amount` (`f.cust_amt_60m` over logins) (RL §2).
- [ ] Unknown phrases (not in keyword table) read a missing fact; never compute your own (RL §1.6.5). Names not in the table are not graded (PS §8.2).
- [ ] Built-ins: `account.balance` = available balance just before the event (money-out only); `txn.hour` = Dhaka hour 0–23; `txn.geo_is_home` only TRANSFER / MFS_CASHOUT (missing on CARD_TXN, BILL_PAY); `txn.amount_pct_of_monthly_avg` = ⌊amount×100/max(1,avg)⌋; `counterparty.is_new` / `first_seen_days` (Dhaka calendar days) / `confirmed_fraud` (boolean, false if not confirmed) / `mins_since_beneficiary_add` (same customer, last add, missing if never), all TRANSFER only (RL §1.5). — 04, 06, 07, 08
- [ ] Features only computed for events that reach step 4 (RL §1.6.6).

## 2. Rule engine (14)
- [ ] Ruleset in force = SESSION_START's or the latest RULES_UPDATE before the event (RL §1). RULES_UPDATE is a complete replacement (PS §9). — 02, 06, 07
- [ ] Order: priority ascending, ties by id in ascending **code-point** order (`"A-9"` < `"a-1"`, `"B-1"` < `"B-2"`) (RL §1.2). — 07
- [ ] `enabled: false` → skipped completely, facts not reported (RL §1.2, PS §8.2). — 07
- [ ] Stop: a matching stop rule ends evaluation; a non-matching stop rule has no effect (RL §1.2). — 07, 08
- [ ] No match → ruleset `default` decision and reason; `matched_rules: []` (RL §1.2). — 07 seq 8 (default DECLINE)
- [ ] `matched_rules` in evaluation order; `reason_codes` from the matched rules, order matters (PS §8.2). **[AMB A1, A2]** — 07 seq 3/4
- [ ] Conditions: empty `all` true, empty `any` false; `not` flips (RL §1.3). — 06, 07
- [ ] Operators: `eq/neq` strict JSON type, case-sensitive strings, no trimming; `gt/gte/lt/lte` numbers only; `in/not_in` (empty: in false, not_in true; different-type elements never equal); `contains_any` NFC + lower-case both sides, empty list false, empty-string element matches any present string, non-string fact false; `is_missing` true for absent or null (RL §1.4). — 06
- [ ] Missing / null / wrong-type fact → leaf false for every op except `is_missing`, **including `neq` and `not_in`**; `not` around it → true (RL §1.4). — 06 seq 4/5
- [ ] Booleans are not numbers ("equals the number 1" never matches a boolean) (RL §1.4). — 06 seq 2
- [ ] Desk conventions decode exactly: boundaries (gte "X or more"/"at least", lte "X or less"/"no more than", gt "more than", lt "less than"), quoted open values, plain-word enums, named types ("the string \"7000\""), "is not equal to"/"is something other than" = neq, "it is not the case that" = not, lists, empty lists, grouping, outcome words, freeze, stop/continue (RL §1.7).
- [ ] Compile failure → 422 COMPILATION_FAILED (takes its seq's turn, duplicate gets same 422); failed START → no rules (default for all); failed UPDATE → previous ruleset stays (RL §1.8). Never expected; we avoid it (D9).

## 3. Concurrency (12)
- [ ] Simultaneous requests for one account never over-approve: available balance checked and updated atomically in seq order (PS §3, §10.1). — 10
- [ ] Bursts of ~30 requests, several nights at once, each answered within 8 s (PS §6.2, §12). — 10
- [ ] Waiting requests (held back for a gap) still answer within 8 s (PS §12).

## 4. Out-of-order handling (12)
- [ ] Process every night in seq order regardless of arrival order; hold later seqs until the earlier ones arrive (PS §2, §6). — 03, 10
- [ ] Never wait forever: after `gap_timeout_ms` (1500) give up the missing seq and continue (PS §3, §6.2). **[AMB A6]** — 03 seq 6
- [ ] Given-up event is not in history and has no money effect (RL §1.6.1). — 03 seq 6 balance
- [ ] Late copy of a given-up seq (≥ 4 s later) → 409 STALE_SEQ (PS §6.2, §8.4). — 03
- [ ] SESSION_START is sent alone first; seq 1 = START, seq N = END (PS §6).

## 5. Consequences / Taka (12)
- [ ] Taka score = Saved_you / Saved_correct (fraud held/declined − 1.5 × legit held/declined), clipped 0..1; exact official rules score 1 (PS §11.1). No extra fraud checks of our own (RL §1.6 street tip).
- [ ] A FRAUD verdict on a TRANSFER confirms its payee whatever we decided; from then on `counterparty.confirmed_fraud` is true for every transfer to that payee; repeat verdict changes nothing more (PS §10.4). **[AMB A7]** — 08
- [ ] Graded against your own night: after a wrong answer later answers are compared with what a correct service would answer given your earlier answers (PS §11).

## 6. Ledger (10)
- [ ] Opening balances from `config.accounts` (PS §10.1).
- [ ] Money in (SALARY_CREDIT, REMITTANCE_IN): always credited, even into a frozen account; APPROVE, `["NONE"]`, no rules (PS §10.1, §10.2 step 1). — 04, 10
- [ ] APPROVE debits; HOLD reserves (lowers available); DECLINE changes nothing (PS §10.1). — 04
- [ ] Approved INTERNAL transfer credits the receiving A- account immediately; held one only on LEGIT (PS §10.1, §10.4). — 01, 04
- [ ] Verdict on an open HOLD: FRAUD releases, LEGIT captures (+ credits INTERNAL receiver). Otherwise no money effect (not a HOLD, already resolved, never processed, given up, in the future, not money) (PS §10.4). — 02, 04, 08
- [ ] Pipeline order: 1 money in → 2 frozen (ACCOUNT_FROZEN) → 3 funds (available < amount → INSUFFICIENT_FUNDS; equal is enough) → 4 rules → 5 hold capacity → 6 freeze → 7 apply & store. Steps 2/3 have `matched_rules: []`, `actions: []` (PS §10.2). — 04 seq 17 (frozen beats funds), 07 seq 9 (amount = balance)
- [ ] HOLD capacity: at most `hold_capacity_per_hour` final HOLDs per Dhaka clock hour of the held event's ts; excess HOLD → APPROVE with `["HOLD_CAPACITY_EXCEEDED"]`, `matched_rules` unchanged; converted ones don't use capacity; capacity never returns (PS §10.3, §10.2 step 5). **[AMB A8]** — 04
- [ ] FREEZE: final decision DECLINE and a matched DECLINE rule has freeze → `actions: [{"type":"FREEZE","account_id":...}]`; account frozen for the rest of the night; later money-out → ACCOUNT_FROZEN (PS §10.2 step 6, §10.5). — 04, 07, 08, 10
- [ ] `balance_after` = available balance of `account_id` after the event, on every money event (incl. declines) (PS §8.2).

## 7. Idempotency (9)
- [ ] Duplicate (same seq, same payload) → exactly the first response, even after a RULES_UPDATE or a verdict changed state (PS §6). **[AMB A3]** — 02, 01, 10
- [ ] Duplicates of ACK events (START, RULES_UPDATE, END) → ACK. — 02
- [ ] Same seq, different payload → 409 PAYLOAD_MISMATCH (PS §8.4). — 01, 02
- [ ] Duplicate of a 422 → same 422 (RL §1.8).
- [ ] Duplicates are not added to history twice (RL §1.6.1).

## 8. Validation (7)
- [ ] 400 MALFORMED_JSON: not JSON, or not an object (PS §8.4). — 01
- [ ] 400 MISSING_FIELD: required field absent or null (memo may be absent/null; `counterparty.first_seen` key required, value may be null) (PS §7.3, §7.6, §8.4). — 01
- [ ] 400 INVALID_FIELD: wrong type or impossible value: non-integer / non-positive amount, unknown rail, malformed timestamp, bad enum, etc. (PS §8.4). **[AMB A4, A5]** — 01
- [ ] 400 UNKNOWN_TYPE, 400 UNKNOWN_SESSION (no SESSION_START), 400 UNKNOWN_ACCOUNT (money event's `account_id` or INTERNAL `counterparty.account_id` not in config) (PS §8.4). — 01
- [ ] 409 STALE_SEQ: arrives after the night moved past its seq without it (PS §8.4). — 03
- [ ] An invalid (400) event changes no state, is not stored, does not take its seq's turn; the valid one with that seq may follow (PS §8.4). — 01
- [ ] Unlisted fields are ignored (PS §7.2). Non-money events → plain ACK; enums exact upper case (PS §8.2).

## 9. Isolation (6)
- [ ] All state per `session_id`; nothing carries across nights; same account ids / seqs in two nights are independent (PS §2, §6). — 09
- [ ] One bad night cannot affect another (PS §11).

## Ambiguities (our reading; record in DECISIONS.md)
- **A1. Several matched rules with different decisions.** Spec never says how they combine. Reading (D5): most severe wins, DECLINE > HOLD > APPROVE. Support: PS §10.2 step 6 "any matched DECLINE rule has freeze" implies several matched rules with possibly different decisions feed one final decision. Tests avoid mixed decisions except none; only same-decision multi-matches are tested (07 seq 3/4).
- **A2. `reason_codes` with several matches.** Reading: reasons of all matched rules in evaluation order (tested, 07). De-duplication of equal reasons and dropping `NONE` when mixed with others are D5 choices, untested on purpose. Open question: whether reasons of matched rules whose decision lost (A1) are included.
- **A3. Duplicate with different `received_at`** (D4). Reading: still a duplicate (ignore `received_at`). PS §7.2: it is network metadata "no rule and no pipeline step uses"; tested in 02.
- **A4. `received_at` earlier than `ts`** (D8): INVALID_FIELD. PS §7.2 guarantees it never happens for valid events, so it would be an "impossible value". Not tested.
- **A5. Enum fields with unknown values** (e.g. `customer.segment: "VIP"`): INVALID_FIELD ("and so on", PS §8.4). Tested in 01. Also: a timestamp with another offset (`Z`) — PS §7.2 says always `+06:00`; we'd treat other formats as malformed only if they fail to parse. Not tested.
- **A6. When the gap timer starts** (D6): from the earliest waiting arrival; all missing seqs below it are given up at once. Spec only says "never wait forever" + 1500 ms.
- **A7. FRAUD verdict on a transfer that was never processed / given up / in the future** (D12): no confirmed-fraud effect, since we never saw its payee. PS §10.4 says "whatever you decided" — that covers held/approved/declined transfers. Tested: FRAUD on a HOLD confirms the payee (08 seq 5 → seq 6, 14); 08 seq 7 (FRAUD on an approved transfer to an already-confirmed payee) only checks it is harmless.
- **A8. HOLD from the ruleset `default`** (default decision HOLD): treated like any HOLD (uses capacity, step 5 applies). PS §10.2 step 5 says "The decision is HOLD", not "a rule said HOLD". Not tested.
- **A9. Duplicate arriving while the original is still waiting for a gap**: must get the same response as the original, so it must wait for it (PS §6). Not tested.
- **A10. Non-transfer `ANALYST_VERDICT` targets and repeated LEGIT/FRAUD on resolved holds**: no money effect (PS §10.4). Tested (04 seq 7, 19).
