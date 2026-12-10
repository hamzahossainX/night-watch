# Independent judge report — Night Watch

**Judge role:** external, adversarial reviewer. Not a team member.
**Audit window:** 10 Dec 2026, 18:40 – 19:45 BST.
**Artifact under test:** `night-watch` @ `9c04f6a6f7e1a3684971efce6ea0a232ffdcee89`
("LLM comparison summary", 19:31:35 +0600) and the live deployment
<https://night-watch-kappa.vercel.app>.
**Governing documents:** `Night_Watch_Problem_Statement.pdf` (PS), `Night_Watch_Rule_Language.pdf` (RL),
`rulebook.pdf` (RB), `Night_Watch_Night_0.json`.
**Deadline:** 22:00 BST today. **~2 h 25 min left at the time of writing.**

---

## 0. First: did this audit change any code?

**No.** Not one line of project code, config, test, or deployment was modified by this audit.

- Every probe, harness and script written during the audit lives **outside the repository**, in
  `/tmp/opencode/judge/`: `probe.ts`, `feature_probe.ts`, `structure_probe.ts`, `e2e_probe.ts`,
  `fact_probe.ts`, `op_probe.ts`, `parser_extra.ts`, `parser_extra2.ts`, `live_rush.ts`,
  `live_hold_burst.ts`.
- `git status --short` in the repository was **empty** at the start and at the end of the audit.
- `git log -1` shows HEAD `9c04f6a` at 19:31:35, committed by another agent working in parallel, not by
  this audit. `src/` and `api/` mtimes predate or belong to that agent's commits.
- Three Markdown files are added by this audit, and only Markdown: `docs/JUDGE_REPORT.md` (this file),
  `docs/APPEALS.md`, `docs/PRE_SUBMIT_CHECKLIST.md`. Documentation is requested output, not code.
  **They are uncommitted.** Commit them or discard them as the team prefers; either way they do not
  change behaviour.

> Caveat a judge must state: `github.com/hamzahossainX/night-watch` answered **404** to an anonymous
> request throughout the audit, so the code could not be independently verified against the *deployed*
> bundle. The commit hash of the deployed version is **not recorded anywhere in the repository or on
> `/diag`**. Everything below assumes the deployed code equals HEAD `9c04f6a`; the team must prove that,
> not the judge. See Finding F1.

---

## 1. Verdict

**This is a strong submission whose score is now limited by submission compliance and one unhedgeable
semantics ambiguity — not by code quality.**

I tried to break it for an hour and could not. Night 0 is reproduced exactly, including the part most
services get wrong (`seq 6`: HOLD, `balance_after 65000`, and the four facts
`{f.mins_since_sim_swap:15, counterparty.is_new:true, f.out_count_10m:0, f.failed_logins_45m:2}`). The
full 479-delivery suite passes **against the live URL**, not just locally. A 30-request simultaneous
burst produces 30 distinct, correct balances. A HOLD burst with capacity 5 produces exactly 5 HOLDs.

**Estimated score: ~93 / 100. Defensible range 79 – 97.**
That range is wide for one reason: hidden rule *wording* (Finding F5) and the multi-match semantics
(Finding F6) are the only two places where a systematically correct implementation can still lose
batches of checks at once.

**Biggest threat is not technical.** As of 19:45 the repository is private, no deployed commit hash is
recorded, and there is no explanation video. RB §3.1 makes the repository link **and commit hash** part
of the submission; PS §13 makes the video a required deliverable and PS §11.2 makes it the third
tie-breaker. This is fixable in 20 minutes and is worth more than any remaining code change.

---

## 2. Evidence base

Every claim below is reproducible. Commands are shown so a second judge can rerun them.

| # | Check | Command / target | Result |
|---|---|---|---|
| E1 | Type safety | `npx tsc --noEmit` | clean, exit 0 |
| E2 | Local night suite | `LLM_DISABLED=1 npx tsx test/run.ts` | **479 / 479** |
| E3 | Parser suite | `npx tsx test/parser_check.ts` | **136 / 136** |
| E4 | **Live** night suite | `BASE_URL=https://night-watch-kappa.vercel.app npx tsx test/run.ts` | **479 / 479** |
| E5 | Night 0 exactness | `test/night0.json` | **7 / 7**, byte-identical bodies |
| E6 | Feature wordings | judge probe, 40 phrasings → 1 expected leaf each | **40 / 40** |
| E7 | Structural conventions | judge probe, 23 phrasings (outcome-first, "three things", both/either, empty groups, typed literals) | **23 / 23** |
| E8 | Hand-computed fact values | judge probe, 69 values across every `f.*`, built-in and counterparty fact | **69 / 69** |
| E9 | Operator semantics | judge probe, 18 edge cases (type strictness, empty arrays, NFC, missing) | **18 / 18** |
| E10 | End-to-end pipeline | judge probe, 20 hand-built nights (capacity, freeze, internal credit, verdicts, stale, duplicate) | **20 / 20** |
| E11 | Live 30-way concurrency | 30 truly simultaneous transfers, one account | 30 × 200, 30 distinct balances, max **1.394 s** |
| E12 | Live HOLD capacity burst | 30 simultaneous, rule HOLDs, capacity 5 | exactly **5 HOLD**, 25 `HOLD_CAPACITY_EXCEEDED`, final balance exact, `matched_rules:["H"]` preserved |
| E13 | Isolation | two nights in parallel | both completed, 10 + 10 responses, no cross-talk |
| E14 | Health | `GET /health` | 200 `{"status":"ok"}` in **0.43 s** |
| E15 | Malformed body | `POST /decide` with `{` and with `[]` | 400 `MALFORMED_JSON` both |
| E16 | Runtime diag | `GET /diag` | store `redis`, RTT 3–7 ms, region `iad1`, Groq + Gemini keys present |
| E17 | Secret hygiene | `git log -p --all` scan for `gsk_`, `AIza`, `sk-`, Upstash URL/token | none found; `.env.local` ignored |
| E18 | Repo provenance | first commit, commit count | first commit 18:33:49 (after 18:00 reveal), 20 commits during the event |
| E19 | Repo visibility | anonymous `api.github.com/repos/hamzahossainX/night-watch` | **404 → private** |
| E20 | Parser gaps (LLM off) | judge probe, 3 phrasings | **compile to unknown** — see F5 |

Note on E20: the live deployment has the LLM fallback enabled (E16), so those three phrasings would
probably be rescued at runtime. The gaps only bite if the fallback is rate-limited, slow, or disabled.

---

## 3. Dimension-by-dimension scoring

Marks per PS §11. "Low / Expected / High" is this judge's 80% confidence band, not a promise.

| Dimension | Marks | Low | Exp | High | Basis |
|---|---:|---:|---:|---:|---|
| Facts & features | 18 | 15.5 | 17.5 | 18 | E6, E8, E9: every keyword and every hand-computed value correct |
| Rule engine | 14 | 10 | 12.5 | 14 | E5, E7: priority, ties, enabled, stop, empty groups, typed literals all correct; exposed to F6 |
| Concurrency | 12 | 9 | 11 | 12 | E11, E12: exact under a true 30-burst; headroom to the 1.5 s gap is thin (F7) |
| Out-of-order handling | 12 | 8 | 10.5 | 12 | arrival markers + gap give-up verified in E10; risk under a slow-Redis burst |
| Consequences (Taka) | 12 | 9 | 11 | 12 | Night 0 `saved_reference` reproduced; rules applied exactly is the 1.0 strategy |
| Ledger | 10 | 8.5 | 9.5 | 10 | hold reserves, freeze blocks out / allows in, internal credit only on approve/LEGIT |
| Idempotency | 9 | 8 | 9 | 9 | duplicate after `RULES_UPDATE` replays; `received_at`-insensitive key; 409 on real mismatch |
| Validation | 7 | 5.5 | 6.5 | 7 | 61 edge deliveries + E15; `type`-field ordering is a judgement call (F6b) |
| Isolation | 6 | 5.5 | 6 | 6 | E13; all keys namespaced by `session_id` |
| **Total** | **100** | **79** | **93.5** | **97** | |

Why not higher than 97: the hidden nights are explicitly "other rulesets, other wording, other
thresholds" (PS §14), and two independent systematic risks (F5 wording, F6 multi-match) each have the
power to move a whole dimension. A judge who claims 100 is guessing.

Why not lower than 79: nothing I built could produce a wrong answer against the documented semantics.
The failures I found are all *undocumented ambiguity* or *operational*, never a plain bug.

---

## 4. Findings, ranked by marks actually at risk

### F1 — CRITICAL, compliance: the submission is currently incomplete
**Marks at risk: up to 100 (the whole entry).**

| # | Requirement | Text | Status at 19:45 |
|---|---|---|---|
| a | Repo public **or shared with the organiser** | RB §4.1, PS §13.2 | **FAIL** — anonymous API returns 404 |
| b | Commit hash of the **deployed** version | RB §3.1 | **FAIL** — not in README, not on `/diag`, not in any doc |
| c | Explanation video | PS §13.3, PS §11.2 tie-break #3 | **FAIL** — absent |
| d | README with setup, tech stack, AI tools | RB §3.1, §4.1 | PASS — "AI tools used" and "Credits" sections exist |

RB §4.1 allows making the repo public *after* the deadline, so (a) is not fatal **yet** — but PS §13
asks for it at submission, and a private repo blocks the "code may be reviewed for originality" step in
RB §3.1. Do it before 22:00, don't rely on the grace clause.
(b) is the dangerous one: without a recorded SHA, the team cannot prove the deployment was not changed
after 22:00, and RB §3.1 says *"changing the deployment after the deadline sets the score to zero."*
(c) decides ties by PS §11.2 rule 3 and is a listed deliverable.

### F2 — HIGH, operational: Redis free-tier quota can zero multiple nights
**Marks at risk: up to 100.**

`/diag` reports the store is Upstash Redis. If the plan's daily command quota is exhausted during the
48-hour window, `/decide` starts failing while `/health` keeps returning 200 (health is a constant
string response, by design and by PS §5). The grader sees a healthy URL and a dead API — every check
until recovery fails, and PS §5.1 says there are **no reruns**.
Actions: confirm the Upstash plan and daily limit, set a billing alarm, and confirm the in-memory
fallback path exists for local runs only (it cannot help across stateless Vercel invocations).

### F3 — HIGH, functional: parser gaps on plausible wording (only when the LLM is off)
**Marks at risk: 2–8, concentrated in Facts / Rule engine / Consequences.**

With `LLM_DISABLED=1`, these three phrasings compile to `unknown` and the rule becomes inert:

1. `If the payee has been paid before, ...`
2. `If the salary was paid by "ACME", ...`
3. `If the remittance came from "Malaysia", ...`

Every other phrasing I tried (40 feature wordings, 23 structural forms, boundary/negation/list
conventions) compiled exactly. See APPEALS §5 for why 1 is arguably outside RL §1.7, and why 2–3 are the
real exposure: `event.source` is defined as "Who paid the salary", so "was paid by" is a fair paraphrase.
Mitigation exists at runtime (LLM fallback, E16); the residual risk is latency inside the 8 s budget and
fallback quota.

### F4 — MEDIUM-HIGH, semantic: multi-match ambiguity (decision D5)
**Marks at risk: 0–14 directly, with ripple into every later event of an affected night.**

PS §8.2 says `reason_codes` come "from the matched rules … Order matters" and `matched_rules` are "rule
ids in evaluation order", but **neither PS nor RL states which decision wins when several non-stop rules
match**. The implementation takes the most severe (`DECLINE > HOLD > APPROVE`), collects every matched
reason in evaluation order with duplicates removed, and returns all matched ids in evaluation order.
This is the single largest unhedgeable risk in the submission and the main subject of `APPEALS.md`.
Assessment: the reading is sound and better than "first match wins", because `stop` would otherwise be
meaningless and because PS §10.2 step 5 says "matched_rules does not change" when a HOLD is downgraded —
implying the matched set can be longer than one.

### F5 — MEDIUM, timing: gap give-up vs a slow burst
**Marks at risk: 0–6 (Concurrency + Out-of-order).**

PS §6.2 fixes the gap at 1500 ms and the in-wave stagger at ≤100 ms. Live, a 30-way burst reached
**1.394 s** — inside the gap, but with under 110 ms of margin. If Redis slows during grading, an event
that demonstrably arrived can be treated as missing and answered `STALE_SEQ`, which PS §8.4 defines as
"arrives after the night has already moved past its seq". The arrival-marker mechanism (`nw:arr:*`) is the
right mitigation and it worked in every run I made; the residual risk is real but small.

### F6 — LOW-MEDIUM, judgement calls (each worth ≤1 check if wrong)
- **F6a `type` not a string.** Implementation: non-string `type` → `400 INVALID_FIELD`; unknown string →
  `400 UNKNOWN_TYPE`. PS §8.4 defines `UNKNOWN_TYPE` as "type is not one of the event types" and
  `INVALID_FIELD` as "a field has the wrong type". Both readings are defensible; the chosen one follows
  the "wrong type" clause. See APPEALS §4.
- **F6b Unreadable rule → never matches, never 422.** PS §8.4 says 422 is "never the expected answer";
  RL §1.8 says a 422 costs the event *and* every later answer. Returning 200 ACK with the unreadable rule
  inert strictly dominates. See APPEALS §3.
- **F6c Facts include facts read by enabled rules that were never evaluated** (after a matched stop).
  This follows PS §8.2's literal "every enabled rule of the live ruleset reads", and it is what makes
  Night 0 `seq 6` match. See APPEALS §6.

### F7 — LOW, hygiene: public night residue
`scripts/flush-sessions.ts` exists to delete `nw:*` keys for public nights (e.g. `S-014`). PS §6 says
every graded night has a fresh `session_id`, so the probability of collision is near zero — but the flush
costs nothing and removes a whole class of "why is seq 1 a duplicate?" surprises. Run it before 22:00.

### F8 — LOW, provenance: HEAD moved during the audit
HEAD advanced from `95b5b56` to `9c04f6a` while this audit ran (parallel agent commits). That is normal
before the freeze, but it means: **freeze first, deploy, record the SHA, then submit.** Recording a SHA
before the last redeploy is worse than recording none.

---

## 5. Hidden-night risk model (what actually decides the placement)

PS §11 grading is **relative to your own night**: after a wrong answer the night diverges, and later
answers are compared with what a correct service would answer *given your earlier answers*. Two
consequences a judge should state plainly:

1. A wrong decision is not charged twice; the night bends to your answer. This **caps** the damage of any
   single semantic disagreement (F4) — it does not multiply it.
2. A wrong *fact value* or a missing fact, by contrast, is charged per field per event, and there are 18
   marks on facts. E8 (69/69 hand-computed values) is therefore the most valuable single result in this
   report.

The dimensions most exposed to wording are Facts & features and Rule engine; the dimensions most exposed
to infrastructure are Concurrency, Out-of-order and Consequences. Compliance (F1) is binary and dominates
everything else.

---

## 6. What I would do in the next two hours, in order

1. **Freeze code now.** No further source changes. Every change after this point is a new deployment
   risk with zero upside.
2. **Make the repository public or invite the organiser account** (PS §13.2, RB §4.1).
3. **Deploy the frozen HEAD, then write the resulting commit SHA into the submission form and the
   README** (RB §3.1). Verify with `git rev-parse HEAD` *after* the last deploy.
4. **Record a 2–4 minute explanation video.** No slides required (RB §7.1): show `/health`, replay
   Night 0 `seq 6`, show the 30-burst, explain the parser + LLM fallback and the Redis lock. It is a
   tie-breaker (PS §11.2) and a deliverable (PS §13.3).
5. **Run `scripts/flush-sessions.ts`**, then `GET /health` and one `POST /decide` from a clean session.
6. **Confirm Redis quota** for 48 h; upgrade the plan if the daily cap is under ~1 M commands.
7. **Submit** base URL + repo + SHA + video before 22:00, and **do not redeploy afterwards**
   (RB §3.1: score becomes zero).
8. Keep the service online to **14 Dec 22:00** per RB §3.1 even though PS §12 says 12 Dec 22:00 —
   see APPEALS §0 on the window conflict.

---

## 7. Judge's summary

- **Code quality:** high. Small, typed, test-dense, no hardcoded answers, secrets ignored, CI on push.
- **Spec fidelity:** high on everything the documents state; the only disagreements are where the
  documents are silent (F4) or self-contradictory (F6a).
- **Robustness:** demonstrated, not asserted — live concurrency, live capacity cap, live isolation.
- **Submission readiness:** **the weak link.** Three of four required deliverables are missing at 19:45.
- **Score:** ~93 / 100 (79–97), *conditional on F1 being fixed before 22:00*. If the repository stays
  private and no SHA is recorded, a literal reading of RB §3.1 can take the score to zero regardless of
  how good the code is.

*Signed: independent judge, 10 Dec 2026, 19:45 BST. No project code was modified.*
