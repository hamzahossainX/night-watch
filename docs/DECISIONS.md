# Decision log

Every design decision and every reading of an ambiguous spec sentence goes here, with the reason.
Spec references: PS = Problem Statement, RL = Rule Language. Status: **FINAL**, **OPEN** (needs judge review), **CHANGED**.

| # | Decision | Why | Status |
|---|----------|-----|--------|
| D1 | Host on Vercel (free Hobby) with Upstash Redis (free) for state. | Team choice: free, already used. Serverless needs shared state, so all night state lives in Redis. | FINAL |
| D2 | TypeScript on Node.js, plain Vercel Functions in `api/` (no Next.js). `/health` and `/decide` are rewrites to `api/*`. | Best-supported runtime on Vercel; frontend is not judged (PS §2). | FINAL |
| D3 | One Redis key per night holds the whole night state as JSON; every request takes a per-session lock (`SET NX PX`), reads, processes, writes, unlocks. | Gives correct concurrency/ledger (PS §3 "Money is real") with simple engine code. Nights are small. | FINAL |
| D4 | Duplicate detection compares the whole event **except `received_at`** (canonical JSON). Same → replay the stored response; different → 409 PAYLOAD_MISMATCH. | PS §6: duplicate = same seq, same payload. `received_at` is network metadata and may differ between copies. | FINAL (judge: KEEP) |
| D5 | Several matched rules: the most severe decision wins (DECLINE > HOLD > APPROVE). `reason_codes` = reasons of the matched rules in evaluation order, de-duplicated, `NONE` dropped unless it is the only one. | Spec never states the combination. PS §10.2 step 6 says "any matched DECLINE rule has freeze", which implies decisions are combined, not first-match. | FINAL (judge: KEEP) |
| D6 | Gap timeout: when events wait for a missing seq for `gap_timeout_ms` (measured from the earliest waiting arrival), every missing seq below the first waiting one is given up at once. | PS §3 "never wait forever"; 8 s request timeout leaves no room to wait per missing seq. | FINAL |
| D7 | A seq that was given up, or any seq below the night's cursor that has no stored response → 409 STALE_SEQ. | PS §8.4. | FINAL |
| D8 | `received_at` earlier than `ts` → 400 INVALID_FIELD. | PS §7.2 says it is never earlier; an "impossible value" (PS §8.4). | FINAL (judge: KEEP) |
| D9 | Never answer 422. A rule we cannot read at all (parser and LLM both fail) becomes a rule that never matches (APPROVE/NONE, no stop) and the ruleset is still ACKed (judge F3). An unlinkable phrase becomes an unknown (missing) fact and the rest of the rule still runs. | RL §1.8: the expected answer is always ACK, so 422 always loses that check; RL §1.5: undefined facts are missing anyway. | FINAL |
| D10 | Rules are compiled by a deterministic parser built from the RL §1.7 conventions and the keyword table. When it cannot link a phrase (or fails), an LLM fallback compiles the whole rule: Groq `openai/gpt-oss-120b` first, then Gemini `gemini-flash-latest`, rotating over the keys in env `GROQ_API_KEYS` / `GEMINI_API_KEYS`; 3.5 s per call, 5 s total, rules compiled in parallel, results cached in Redis by text hash and validated against the keyword table (non-keywords become missing facts). Only rule text is ever sent; memos never. | Free, fast (8 s limit), deterministic first; LLM covers paraphrases the parser misses. Keys live only in Vercel env / local `.env.local`, never in the public repo. | CHANGED |
| D11 | `facts` holds every built-in fact and feature read by any **enabled** rule of the live ruleset (even rules after a stop), null when missing. No `event.*`, no unknown names. Not sent (empty `{}`) when the event did not reach the rule engine. | PS §8.2. Night 0 seq 6 shows facts of both rules. | FINAL |
| D12 | ANALYST_VERDICT has money/fraud effects only when `ref_seq < seq` and the referenced event was processed. | PS §10.4 ("still in the future", "never processed", "given up" → no effect). | FINAL |
| D13 | HOLD capacity is counted per Dhaka clock hour of the held event's `ts`; only final HOLDs count; capacity never returns. | PS §10.3. | FINAL |
| D14 | Non-money events never run rules and always get the plain ACK. | PS §8.2, §10.2. | FINAL |
| D15 | Invalid (400) events change no state and do not take their seq's turn. Stateless checks run before the lock; UNKNOWN_SESSION / UNKNOWN_ACCOUNT under the lock. | PS §8.4. | FINAL |
| D16 | Commits carry no co-author trailers. | Team rule. | FINAL |
| D17 | Arrival markers: every valid request records `nw:arr:<sid> seq → time` before queueing for the lock. The gap timeout never gives up a seq whose request arrived less than 4 s ago. | Judge F1: in a 30-request rush with slow Redis, waiting seqs reached the 1.5 s deadline before earlier seqs got the lock and wrongly gave them up. | FINAL |
| D18 | Save night + new responses + unlock in one Redis EVAL; waiting requests poll a small per-seq response hash every 40 ms (not the whole night); lock retry 6–20 ms with jitter. | Judge F1/F2: fewer round trips inside the lock and far fewer Redis commands/bytes. | FINAL |
| D19 | The local dev server lives in `scripts/`, not `src/server.ts`. | Vercel auto-detected `src/server.ts` as the app entry and bypassed `api/` (live 404). | FINAL |
