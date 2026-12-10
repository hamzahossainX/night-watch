# Readiness audit (independent judge, 10 Dec 19:08–19:40)

Scope: spec_text (Problem Statement, Rule Language, Rulebook), README, docs/*, src/*, api/*, vercel.json, git history, live `/health` and `/diag`.
The job here is to find why we might not win. Nothing in this file changes behaviour.

Verified at 19:10:
- `LLM_DISABLED=1 npx tsx test/run.ts`: 307/307. `npx tsx test/parser_check.ts`: 136/136. `tsc --noEmit`: clean.
- Live `GET /health`: 200 `{"status":"ok"}`, 0.36 s from Bangladesh (route `bom1::iad1`). `/diag`: store `redis`, Redis RTT 3–4 ms, region `iad1`, Groq and Gemini keys present.
- Git history (`git log -p --all`): no Groq (`gsk_`), Google (`AIza`), Upstash URL/token, `sk-` or Bearer strings. `.env.local` is ignored by both `.gitignore` and `.vercelignore`.
- GitHub `hamzahossainX/night-watch` answers 404 to an anonymous API call, so the repository is **private** right now.

---

## 1. Scoring audit (PS §11, 100 marks)

Every graded field is one check: status/error code, `decision`, `reason_codes`, `matched_rules`, `actions`, `balance_after`, and each value in `facts`. After a wrong answer, later answers are graded against our own night, so one mistake is not counted again. Only the hidden nights count. Night 0 scores nothing.

Our test nights were written by the same team (and the same AI) that wrote the code. A misreading of the spec would appear in both the code and the expected answers, so 307/307 shows the code matches our reading of the spec. It does not show our reading is right. The confidence figures below allow for that.

| Dimension | Marks | What the grader likely sends | Our evidence | Confidence | Expected |
|---|---|---|---|---|---|
| Facts & features | 18 | Every `f.*` and built-in fact an enabled rule reads, on every event that reaches the engine. Different windows and keys per night, plus rules that read features no earlier rule read. | 05_features, 06_operators, 11–17 adversarial nights, Night 0. REVIEW "Verified correct" checks all 49 feature keywords against RL §2. Parser 136/136. | Medium | 12–16 |
| Rule engine | 14 | Priority and id order, stop, disabled rules, default, several matches, freeze, typed values ("the number 1"), unknown facts. | 07_rule_engine, 17_typed_values, 06_operators, parser suite. | Medium | 9–12 |
| Concurrency | 12 | Bursts of up to about 30 requests on one account, several nights at once. | 10_concurrency, 16_rush_one_account, 20_rush30 (passes live 3 times). Redis lock plus arrival markers. | Medium-high | 9–11 |
| Out-of-order | 12 | Waves with up to 100 ms stagger, dropped seqs (1500 ms gap), late copies at least 4 s after give-up giving STALE_SEQ. | 03_out_of_order, 15_dormant_dropped, 20_rush30 (dropped seq), Night 0 wave [4,3]. | Medium-high | 9–11 |
| Consequences (Taka) | 12 | Saved_you / Saved_correct per fraud night, clipped to 0..1. The attacker returns after a miss. | 08_consequences, 12_mule_chain, 13_elderly_scam, 14_card_testing. | Medium | 8–11 |
| Ledger | 10 | `balance_after` through holds, verdicts (capture/release), INTERNAL credits, freeze, money-in to a frozen account. | 04_ledger, 16_rush_one_account. | High | 8.5–10 |
| Idempotency | 9 | Duplicates before and after a RULES_UPDATE, duplicates of a pending seq, PAYLOAD_MISMATCH. | 02_idempotency, Night 0. | High | 8–9 |
| Validation | 7 | One problem per invalid event: MALFORMED_JSON, MISSING_FIELD, INVALID_FIELD, UNKNOWN_TYPE/SESSION/ACCOUNT. | 01_validation (largest single file). | High | 6–7 |
| Isolation | 6 | Same account ids and seqs in parallel nights. | 09_isolation. All Redis keys are per `session_id`. | High | 5.5–6 |
| **Total** | **100** | | | | **75–93, central about 84** |

This range assumes the infrastructure holds for the whole evaluation window. If Upstash runs out of quota or Redis is unreachable, every `/decide` returns 500 from that moment on, and the score falls in proportion to the checks that remain (section 3).

### Remaining risks per dimension, specific

**Facts & features (18) and Rule engine (14): the parser is the single point of failure.**
- A phrase linked to the wrong keyword loses that fact check on every event, and also the decision checks wherever the rule's outcome flips. Close neighbours that a paraphrase could confuse: `f.out_count_{10,15,20,25,30}m` vs `f.out_cnt_60m`, `f.failed_25m` vs `f.failed_logins_{20,30,45,60}m`, `f.senders_15m` (current event counts) vs `f.payers_60m` (does not) vs `f.senders_to_cp_60m` (counts), `f.card_30m` / `f.card_txn_15m` / `f.card_cnt_5m` / `f.card_count_10m`, `f.last_memo` vs `f.last_out_memo`, `f.card_max_30m` vs `f.card_max_120m` (current counts).
- The parser suite (136 cases) was written by us. The desk's hidden wording will differ: "outcome first or last, in one sentence or two" (RL §1.7).
- The LLM fallback only runs when the parser reports an unknown phrase. If the parser links a phrase confidently but wrongly, nothing catches it.
- LLM fallback accuracy is 89–97% on answered calls (docs/LLM_BENCHMARK.md), and Groq allows 8,000 tokens/min per model per organisation. One call is about 2,700–2,900 tokens (system prompt about 5,000 chars plus a keyword sheet of about 6,000), so the whole team gets about 5 fallback calls per minute across both Groq models. When several hidden nights start at once, most fallbacks will hit 429 and drop back to the parser's partial result. Gemini quota was already exhausted today on the better models.
- **D5 is a guess the spec does not settle.** When several non-stop rules match, we take the most severe decision and every matched reason in evaluation order. The spec says only "reason_codes … From the matched rules … Order matters" and "matched_rules … Rule ids in evaluation order". It never says how the decisions combine. The only support is PS §10.2 step 6 ("any matched DECLINE rule"). If the grader uses another rule (for example, the first matching rule decides, or reasons come only from rules whose decision won), every multi-match event loses `decision` or `reason_codes`. Night 0 seq 6 has only one matching rule, so it does not discriminate. I would not change this now; I am listing it because it is the largest single correctness unknown.
- Engine tie-break `src/engine.ts:216` compares UTF-16 units, not code points (REVIEW F5). No realistic effect.

**Concurrency (12) and Out-of-order (12).**
- The order logic runs on the server clock at `iad1`, but the grader's stagger is measured at the grader. Bangladesh→iad1 is about 250–350 ms one way, and jitter on a congested path can reach tens of ms. Within the 100 ms stagger this is harmless. A request delayed by more than about 1.4 s by the network (TCP retransmit, TLS handshake on a new connection plus cold start) can still be given up as missing. Low probability, but it costs both dimensions on that night.
- REVIEW F1 showed that lock starvation with 30 ms per Redis command gave wrong STALE_SEQ answers. Arrival markers fixed it, and live RTT is now 3–4 ms. If Upstash latency spikes during evaluation, there is no defence beyond the markers.
- The 20_rush30 runner staggers sends by 40 ms (`test/run.ts:62`). The grader may fire 30 requests at once, so lock contention is higher than our tests show. Live test ×3 passed with the stagger, not without it.

**Consequences (12).** This dimension follows the decisions: any rule-engine miss on a fraud event shows up here too. Declining legitimate payments costs 1.5× the amount. Over-matching (a rule the parser made too broad) costs more than under-matching.

**Validation (7).** Two choices may be wrong, both low impact:
- `received_at < ts` → INVALID_FIELD (D8). The spec says received_at is "never earlier than ts", so the grader probably never sends it.
- A non-string `type` → INVALID_FIELD rather than UNKNOWN_TYPE (REVIEW F5).

**Isolation (6).** The rulebook says the public test cases are also graded. If Night 0 (`session_id` S-014) is replayed and S-014 keys from earlier testing are still in Redis (TTL is 7 days, `src/store.ts:170`), SESSION_START is treated as a duplicate and the old night's answers are replayed. `test/run.ts` adds a suffix to session ids, so only raw manual sends could have created S-014. Flush before 22:00 (action 4).

---

## 2. Submission checklist

Sources: Rulebook §3.1 "What to Submit" and "Evaluation", §4.1, §6.2, §8.2. PS §4, §5, §12, §13.

Note that the two documents give different uptime ends. **PS §4/§12 say 12 Dec 22:00, but Rulebook §3.1 says "online and unchanged until the finalists are announced (14 December 2026, 10:00 PM)".** Plan for 14 Dec 22:00.

| # | Requirement | Source | Status | Missing / action |
|---|---|---|---|---|
| 1 | Public HTTPS base URL (no localhost or tunnel) | RB §3.1, PS §5 | ✔ | Submit `https://night-watch-kappa.vercel.app`, the production alias, not a per-deployment URL (deployment protection can 401 those). |
| 2 | `GET /health` → 200 `{"status":"ok"}` within 90 s | PS §5, §12 | ✔ | 0.36 s measured. Health does not touch Redis, so it stays green even when Redis is down (good for readiness, but it will not warn you). |
| 3 | `POST /decide` answers within 8 s | PS §5.1, §12 | ✔ (with margin) | Budget is 7.2 s server-side (`src/handler.ts:10`), plus about 0.3–0.5 s network to Bangladesh, plus cold start. Worst case: a SESSION_START with an LLM fallback (6 s budget, `src/compile.ts:162`) on a cold instance lands around 7–7.5 s. |
| 4 | GitHub repository link | RB §3.1, PS §13 | ✘ | Repo is **private** (anonymous API 404). Make it public, or add the organiser account as a collaborator. Rulebook §4.1 allows this "after the deadline", but doing it now removes the risk of forgetting. History is clean of secrets. |
| 5 | Commit hash of the deployed version | RB §3.1 | ✘ | Not recorded anywhere. Other agents are still changing `package.json`, `vercel.json` and adding `api/openapi.ts`, `api/swagger.ts`. Procedure: commit everything → push → deploy that exact commit to production from a clean tree → put the SHA in the form. Optionally note it in the README. |
| 6 | README: setup | RB §3.1, §7 | ✔ | "Run locally" section. |
| 7 | README: tech stack | RB §3.1 | ✔ | "Stack" section. |
| 8 | README: AI tools used | RB §3.1, §4.1, §6.1 | ✔ (inconsistent) | README line 78 names Groq `openai/gpt-oss-120b`. The code's default chain is `qwen/qwen3.8-27b` then `openai/gpt-oss-120b` (`src/compile.ts:68`), and Gemini `gemini-flash-lite-latest` (`:69`). DECISIONS D10 says `gemini-flash-latest` and "5 s total"; D21 supersedes it but D10 still reads as current. Fix the README line. |
| 9 | Credit all open-source libraries, APIs and services | RB §4.1 | ✘ (partial) | `@upstash/redis` and `marked` are mentioned in passing, but `tsx`, `typescript` and `@types/node`, plus Vercel, Upstash, Groq and Google Gemini as services, are not listed as credits. The new swagger/openapi work adds more. Add a "Credits" list. |
| 10 | Explanation video | PS §4 ("the form (base URL, GitHub repository, explanation video)"), §11.2, §13 | ✘ | Not made. PLAN.md has it at 21:30. It only breaks ties (third key after total score and Taka), but the form asks for it. Record 3–5 min: architecture, the parser and LLM fallback, ordering and lock, a live curl. Upload as unlisted and test the link logged out. |
| 11 | New repo created after the reveal; commit regularly | RB §4.1 | ✔ (with a perception risk) | First commit 18:33:49, 33 minutes after the reveal, with 2,686 lines (parser.ts 611 lines). All commits are after 18:00. An originality reviewer could still ask how that much code was written in 33 minutes. Answer that in the README (AI-assisted, subagent roles, PLAN.md timeline) and make sure every member can walk through it (RB §3.1, §4.1: "Every member must be able to explain the code"). |
| 12 | No commits or redeploys after 22:00 | PS §4, RB §3.1 ("changing the deployment after the deadline sets the score to zero") | ✔ for now | If the Vercel project is connected to GitHub, a push after 22:00 redeploys automatically. Agree a code freeze at about 21:30 and a hard stop on pushes at 21:55. Changing env vars or keys after the deadline also counts as changing the deployment. |
| 13 | Uptime through the window | PS §12, RB §3.1 | ? | Depends on the Upstash quota and Groq/Gemini keys staying valid until 14 Dec (section 3). |
| 14 | No hard-coded or faked outputs; no attacking the grader | RB §6.2 | ✔ | Nothing is keyed on Night 0 ids. Facts and answers are computed. |
| 15 | Team leader submits through the form; Team ID quoted | RB §2.1, §2.3 | ? | Out of the code's scope; confirm the leader has the form and the Team ID. |
| 16 | Frontend not required | PS §2 | n/a | `/docs` and `/diag` are extra and ungraded. `/diag` reveals the region and whether LLM keys are set (booleans only); harmless. |

---

## 3. Operational risks

### 3.1 Upstash Redis (highest operational risk)

I measured commands per night by replaying our nights through the real `RedisStore` code against a counting fake Redis with 5 ms latency (scratch hook; repo untouched):

| Night | Deliveries | Redis commands | Per event | Largest night JSON | Bytes read + written |
|---|---|---|---|---|---|
| night0 (one OOO pair) | 7 | 40 | 5.7 | 7.2 KB | 60 KB |
| 04_ledger (in order) | 21 | 124 | 5.9 | 19 KB | 0.45 MB |
| 03_out_of_order | 11 | 104 | 9.5 | 8.9 KB | 0.14 MB |
| 15_dormant_dropped (gap give-up) | 12 | 108 | 9.0 | 10.6 KB | 0.17 MB |
| 16_rush_one_account | 25 | 278 | 11.1 | 27 KB | 0.61 MB |
| 20_rush30 (30 at once, one dropped) | 32 | 687 | 21.5 | 34.5 KB | 1.16 MB |

Where the commands go:
- An in-order event costs 6 commands: `arrive` (HSET + EXPIRE), lock `SET NX`, pipeline GET + HGETALL, and one `EVAL` that saves and unlocks.
- A waiting event adds one `HGET` every 40 ms plus RTT (`src/handler.ts:79-80`), about 20 per second. That polling is 488 of the 687 commands in rush30.
- With 30 truly simultaneous requests, each lock waiter spins `SET NX` every 6–20 ms (`src/store.ts:202-205`). Our runner staggers by 40 ms, so it hides this. My estimate for a real simultaneous burst is another 10–15 commands per event.

Projection for the grader: the number of hidden nights is unknown ("many small simulated banking nights"). At 100–400 nights × 20–40 events × 10–15 commands, the run costs about **20K–240K commands**, plus every live test we run before 22:00 (a full live `npm test` of 307 deliveries is about 3–5K commands).

What the free tier allows is the open question. Check the Upstash console for this database now; I cannot read the plan from here.
- Current Upstash free plan, as I understand it (verify): about 500K commands per month, 256 MB data, a monthly bandwidth cap, and a per-request size limit of at least 1 MB. On that plan we fit, provided this month's usage so far is small.
- Older or marketplace plans had **10K commands per day**. On that plan the grader exhausts the quota within the first few dozen nights. From then on every `/decide` returns 500 (`api/decide.ts:15`) and "every check until it recovers fails".
- Storage and size are not a concern: a night is about 1 KB per event, and 500 nights × about 70 KB is about 35 MB.
- If the quota is tight, the options are:
  - Upgrade to pay-as-you-go. It costs cents for this volume, but needs a card, so the account owner has to do it. Rulebook "unchanged" applies to the deployment, not the database plan, but do it before 22:00 anyway.
  - Raise the poll interval to 80–100 ms. One constant, `handler.ts:79`. It roughly halves the polling cost, and the 8 s budget leaves room. Re-run all tests after the change.

### 3.2 Vercel (Hobby)

- Invocations: the grader's 10K–20K requests are far below the 1M/month Hobby allowance.
- CPU: waiting requests sleep, so Fluid compute's active-CPU meter barely moves. Each request does a JSON parse and serialisation of the night, about 1–10 ms CPU.
- Duration: the longest request is about 7.2 s, under the old 10 s Hobby default and the 300 s Fluid default. `vercel.json` sets no `maxDuration`, which is fine.
- Concurrency: several nights × 30 requests is well inside Hobby limits.
- Cold starts: `/health` and `/decide` are separate functions, so the 90 s health grace does not warm `/decide`. The first `/decide` of each idle instance pays about 0.3–1 s. That matters only on the SESSION_START plus LLM path (section 2 #3).
- Region `iad1`: Redis RTT is 3–4 ms there, against 220 ms from `sin1`, so this is the right trade. The cost is about 0.3 s per request to a grader in Bangladesh. That does not affect correctness, because ordering is judged on server arrival and the stagger is ≤100 ms. It only eats into the 8 s budget.
- If the Hobby fair-use limits were ever exceeded, Vercel pauses the project, which means zero on the remaining checks. Not expected at this volume.

### 3.3 Groq and Gemini

- Groq free tier: 8,000 TPM per model per organisation. Both keys are in one org, so the second key adds nothing. That gives about 2–3 calls/min per model, about 5/min in total. The daily token caps on the free tier also limit total fallback calls to a few hundred per day.
- Gemini: the better models' quotas were exhausted today. Only `gemini-flash-lite-latest` answered.
- Effect: under a parallel grader the fallback mostly returns 429, and we use the parser's partial rule (unknown phrase = missing fact). That is safe, deterministic behaviour, but it means the LLM adds little during evaluation. **The marks depend on the deterministic parser.**
- Determinism across instances: LLM results are cached in Redis by text hash (`nw:kv:llm:*`, 7-day TTL), so a second night with the same text gets the same compile. Misses are not cached, so the same text can compile differently on two nights if one call hits 429 and the other does not. That is acceptable, because each night is graded on its own.
- Keys must stay valid until 14 Dec. Do not rotate them after 22:00 (that changes the deployment's environment).

### 3.4 Failure modes in our own code

| Condition | What happens | Where | Effect |
|---|---|---|---|
| Lock not acquired in 6.5 s | throws → 500 `INTERNAL` | `src/store.ts:204`, `api/decide.ts:13-15` | That event's checks fail. Not stored, so a duplicate retries. |
| Lock holder takes more than 4 s (lock `px: 4000`) | A second holder can enter; last writer wins and an update can be lost | `src/store.ts:202` | Only if Redis stalls about 4 s mid-section. Very unlikely at 4 ms RTT. |
| Waiting event exceeds 7.2 s | 503 `{"error":"TIMEOUT"}` (not a spec code) | `src/handler.ts:94` | Same result as a grader timeout. Fine, but undocumented. |
| Redis unreachable or quota exhausted | `arrive` throws → 500 on every `/decide`; `/health` stays 200 | `src/handler.ts:54` | Total loss until it recovers. No fallback is possible, because state must be shared across instances. |
| LLM slow | 6 s budget, then the parser result | `src/compile.ts:162` | SESSION_START may land at 7–7.5 s on a cold instance. |
| Parser throws and LLM fails | Rule becomes never-matching APPROVE/NONE; ruleset still ACKed (D9) | `src/compile.ts:26` | Correct ACK; that rule's effects are lost. |

---

## 4. Code quality review (strict senior reviewer)

**Score: 71 / 100.**

| Area | Score | Notes |
|---|---|---|
| Structure | 8/10 | Clear split: validate → handler → engine → facts; parser/compile; store. Thin `api/` adapters. A memory store for local runs and tests. |
| Naming | 7/10 | Mostly clear. Terse names in hot code (`n`, `h`, `arr`, `rs`, `ev`, `r`, `m`, `d`) make `handler.ts` and `store.ts` harder to read than needed. |
| Comments | 8/10 | Comments cite spec sections (PS §, RL §) and explain the why. The Redis layout is documented at the top of `store.ts`. |
| Dead code / leftovers | 6/10 | `test/llm_system_v2.txt` and `v3.txt` are bench artefacts. `// eslint-disable-next-line` at `src/store.ts:260`, but there is no ESLint. A generic `get/set` KV on `Store` is only used by the LLM cache and `/diag`. |
| Error handling | 6/10 | Spec errors are handled exactly. Infrastructure errors become a generic 500. `catch(() => {})` swallows Redis errors silently (`handler.ts:71`, `store.ts:222`, `compile.ts:159,177`). There is no structured logging, so a grader-time incident cannot be diagnosed from Vercel logs. |
| Typing | 5/10 | `strict: false`, `noImplicitAny: false` (`tsconfig.json:7-8`). 63 explicit `: any` (validate 16, facts 14, engine 11, compile 8, store 7, parser 4, handler 2, api 1). `Reply.body: any`, the `Store.locked` callback is `any`, and events are `any` throughout. |
| Tests | 8/10 | 18 nights plus Night 0 (307 checks), 136 parser paraphrases, a live mode (`BASE_URL`), and generated reports in TEST_CASES.md. No unit tests for `store.ts` against real Redis semantics. Expected answers come from the same team, so errors are correlated. |
| Lint / CI | 2/10 | No ESLint or Prettier, and no GitHub Actions. `npm run typecheck` exists but is not part of `test:all`. |
| README | 7/10 | Covers setup, stack, a file map, how it works and AI tools. Missing: credits list, team members, submission block (URL, commit, video), a correct model list, and a short "how we built it in 4 hours" note. |
| Secrets hygiene | 10/10 | Keys only in Vercel env and `.env.local`, which is ignored by git and Vercel. History is clean. Only rule text goes to LLMs; memos never do. |
| License | ✔ | MIT `LICENSE` present. `package.json` has no `"license"` field. |
| Consistency | 5/10 | README, D10 and code disagree on LLM models and budget. DECISIONS keeps superseded rows (D10 "CHANGED" next to D21 "FINAL"). |

**What turning on `strict` costs: nothing.** `npx tsc --noEmit --strict --noImplicitAny` reports **0 errors** today, because the code already annotates `any` wherever types would bite. Turning it on is free and has no runtime effect (tsx and Vercel strip types). The real work is the step after: replacing the 63 `any`s with an `Event` union and a typed `Reply`. That is 2–4 hours and touches every module, so not today.

### Changes that would raise the score, smallest effort first

Changes marked **safe** do not touch runtime behaviour and can be done before 21:30. Re-run `npm run test:all` after any change anyway.

| # | Change | Where | Effort | Safe in 2 h? |
|---|---|---|---|---|
| 1 | Set `"strict": true` and delete `"noImplicitAny": false` (0 errors today) | `tsconfig.json:7-8` | 1 min | **safe** |
| 2 | Add `"license": "MIT"`; make `test:all` run `tsc --noEmit` first | `package.json` | 2 min | **safe** |
| 3 | Fix the model names: Groq `qwen/qwen3.8-27b`, then `openai/gpt-oss-120b`, then Gemini `gemini-flash-lite-latest` | `README.md:78` | 2 min | **safe** |
| 4 | Mark D10 as superseded by D21 (or edit it to match) | `docs/DECISIONS.md:17` | 2 min | **safe** |
| 5 | Add a "Credits" list: @upstash/redis, marked, tsx, typescript, @types/node, the swagger/openapi packages being added, plus Vercel, Upstash, Groq, Google Gemini as services | `README.md` | 5 min | **safe** |
| 6 | Add a "Submission" block: base URL, commit SHA, video link, team members | `README.md` | 5 min | **safe** (SHA can only be written after the final commit; put it in the form instead if needed) |
| 7 | Add a short "How this was built" note: reveal 18:00, first commit 18:33, AI-assisted with the roles listed, pointing at PLAN.md and REVIEW.md | `README.md` | 5 min | **safe** |
| 8 | Remove the stray ESLint directive, or add ESLint | `src/store.ts:260` | 1 min | **safe** |
| 9 | Add `.github/workflows/ci.yml`: `npm ci`, `npm run typecheck`, `LLM_DISABLED=1 npm test`, parser check | new file | 10 min | **safe** (no deploy effect; make sure Vercel is not configured to block on checks) |
| 10 | Move `test/llm_system_v*.txt` under `test/bench/`, or say in the README that they belong to `llm_bench.ts` | `test/` | 3 min | safe, low value |
| 11 | Name the magic numbers: `POLL_MS = 40`, `DRAIN_EVERY_MS = 200`, `LOCK_PX = 4000`, `LOCK_WAIT_MS = 6500`, spin 6–20 ms | `src/handler.ts:79,83`, `src/store.ts:202-205` | 10 min | behaviour-neutral, but it touches the hot path; only with a full test and live run |
| 12 | Log infrastructure failures (`console.error` with sid/seq) instead of `catch(() => {})` | `src/handler.ts:71`, `src/store.ts:222`, `src/compile.ts:159,177` | 10 min | mostly safe; logging only |
| 13 | Code-point tie-break for rule ids | `src/engine.ts:216` | 5 min | safe but no realistic effect; skip |
| 14 | Typed `Event` union and `Reply`, removing the `any`s | all `src/` | 2–4 h | **not today** |
| 15 | Split `src/parser.ts` (637 lines of regex) into lexicon, linker and outcome modules, with table-driven phrase lists | `src/parser.ts` | 3+ h | **not today** |

---

## 5. Top actions before 22:00, ranked by expected marks per minute

1. **Check the Upstash plan and month-to-date usage in the console (5 min).** On a 10K/day plan the grader takes us to zero partway through. On 500K/month we fit. If it is tight, upgrade (the owner does this) or raise the poll interval (§3.1).
2. **Make the GitHub repo public, or add the organiser account (2 min).** It is private now and it is a required submission field.
3. **Freeze procedure (10 min).** Code freeze about 21:30. Commit, push, deploy that exact commit to production from a clean tree, and record the SHA for the form. Nobody pushes after 21:55. If Git auto-deploy is on, a later push redeploys and "sets the score to zero".
4. **Flush stale session keys in Redis after the last live test, before 22:00 (3 min).** At least `nw:*:S-014*`, and ideally all `nw:night:*`, `nw:resp:*`, `nw:arr:*`, `nw:lock:*`. Keep `nw:kv:llm:*`, the compile cache. This protects the public Night 0 replay.
5. **Live smoke on the final deployment (5 min).** `/health` from a logged-out machine, then `BASE_URL=… npx tsx test/run.ts test/night0.json test/cases/20_rush30.json test/cases/01_validation.json`. The swagger/openapi changes touch `package.json` and `vercel.json`, which are deploy-breaking surfaces.
6. **README compliance pass (15 min):** credits, correct model names, team members, "how it was built", submission block. Rulebook §4.1 requires credits, and the originality check reads the README.
7. **Record and upload the explanation video (20–25 min).** The form asks for it and it is the third tie-breaker.
8. **Walkthrough rehearsal (15 min).** Each member explains the pipeline, the lock and arrival markers, and the parser in 2 minutes. The organisers may call any team, and an unexplainable 2,686-line first commit is the most plausible disqualification path.
9. **`tsconfig` strict on, `package.json` license, CI workflow (15 min).** Code-quality perception only; zero runtime risk.
10. **D5 sanity check (10 min, read-only).** Re-read PS §8.2/§10.2 and RL §1 as a team and confirm "most severe wins" is the reading everyone defends. Change it only if there is a quoted sentence against it; a late change to the engine is riskier than the unknown.

**Score estimate:** 75–93 out of 100 if the infrastructure holds, central about 84. The low end comes from parser misreadings of hidden wording (Facts, Rule engine, Taka) and the D5 combination guess. The tail risk is operational: an exhausted Upstash quota, a post-deadline redeploy, or a private repo could each cost more than every remaining code improvement combined.
