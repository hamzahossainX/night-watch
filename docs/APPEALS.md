# Appeals brief — Night Watch

**Purpose:** a point-by-point defence of every contested behaviour in the submission, with the exact
clause that supports it, so the team can argue from the documents rather than from intuition.
**Formal route:** RB §8.3 — written appeal to **csefest@cse.ruet.ac.bd**, within **24 hours of the
preliminary results** (results announced 14 Dec 2026, 22:00 per PS §12 / RB §3.1). A disqualification
notice must be appealed within **1 hour**.
**Rule:** argue only what the text says. PS §14 warns hidden nights use other wording; RL §1.7 says "the
text decides". Do not argue that a rule "should" mean something — argue that the text cannot mean anything
else.

Strength key: **A** = text is explicit, near-unbeatable · **B** = text supports us, alternative exists ·
**C** = genuinely open, argue but do not stake the appeal on it.

---

## 0. Ground zero — the evaluation window conflicts between two official documents

| Document | Clause | Window |
|---|---|---|
| PS | §12 "Uptime" | "until **12 December**, 10:00 PM" |
| RB | §3.1 | "until the finalists are announced (**14 December 2026**, 10:00 PM)" |

These cannot both be true. **Strength: A.**

Position: the service will be kept up to **14 Dec 22:00**, the longer and later-published obligation.
If any uptime check is scored between 12 Dec 22:00 and 14 Dec 22:00, that check must be scored against
RB §3.1, not PS §12. State this in the appeal *before* results if possible, so no one is surprised.

Also note RB §3.1's zeroing clause — "changing the deployment after the deadline sets the score to
zero" — refers to *changing the deployment*. It does not forbid the platform from restarting a
container, scaling a cold start, or rotating an expired upstream connection. If a redeploy is ever alleged,
the defence is the recorded commit SHA and the deployment log timestamps.

---

## 1. Ground one — when several non-stop rules match, the most severe decision wins

**This is the main appeal. Strength: B+ (strong, but the documents are silent).**

### What we do
- evaluate enabled rules by `(priority asc, id asc)`;
- stop after the first *matching* rule whose `stop` is true;
- collect **every** matched reason in evaluation order, remove duplicates, never drop a family;
- `decision = max(DECLINE > HOLD > APPROVE)` over the matched set;
- `matched_rules` = every matched id, in evaluation order.

### What the documents say
1. **PS §8.2, `matched_rules`:** "Rule ids in evaluation order." Not "the id of the matching rule" —
   *ids*, plural, ordered.
2. **PS §8.2, `reason_codes`:** "From the matched rules … **Order matters.**" A single winning rule has no
   order to matter.
3. **PS §10.2, step 5:** when capacity downgrades a HOLD to APPROVE, "**matched_rules does not change**."
   The matched set survives a decision change — so the decision is not simply "the rule's decision"; it is
   computed *from* the matched set.
4. **RL §1.2, `stop`:** "If this rule matches, **no later rule is evaluated**." The flag exists precisely
   because evaluation otherwise continues past a match. If the first match decided the outcome, `stop`
   would be redundant.
5. **RL §1.2, `priority`:** "Lower is evaluated first." Evaluation order, not decision precedence.
6. **PS §10.2, step 4:** "Evaluate the live ruleset" — the whole ruleset, subject to `stop`.

### The argument in one paragraph
The language provides `stop` to end evaluation early. Therefore, absent `stop`, evaluation continues and
several rules can match. The response schema then asks for **all** matched ids and **all** reasons in
evaluation order, and step 5 shows the matched set outliving a decision change. A service that returned
only the first match could never produce a multi-element `matched_rules`, could never make `reason_codes`
order meaningful, and would make `stop` a no-op. The only resolution that uses every clause is: accumulate
matches, and resolve the decision by severity, because a weaker later match must not be allowed to
*soften* a stronger earlier one (that would let a `HOLD` rule cancel an `APPROVE`/`DECLINE` that the desk
already triggered). Severity order is forced by the domain: APPROVE < HOLD < DECLINE is the order in which
the pipeline treats risk, and it is the same order used in PS §8.2's decision enum and §10.2's steps.

### Why "first match wins" is the weaker reading
- It makes `matched_rules` and `reason_codes` plural/ordered language meaningless.
- It makes `stop` redundant (RL §1.2 would have no work to do).
- It contradicts PS §10.2 step 5, where the matched set persists after the decision changes.
- It cannot explain why RL §1.2 bothers to say a **non-matching** stop rule "has no effect" — under
  first-match-wins, a matching stop rule would also have no additional effect.

### Relief requested
If any check was marked wrong solely because we returned more than one matched rule, or because a
DECLINE outranked an earlier HOLD, re-score that check against Ground 1.

---

## 2. Ground two — a duplicate is identified by `seq` + payload, and `received_at` is not part of the payload

**Strength: B.**

### What we do
Replay the stored response for a `seq` whose canonical payload matches (JSON with sorted keys,
`received_at` removed). A `seq` whose payload differs → `409 PAYLOAD_MISMATCH`.

### What the documents say
1. **PS §6:** "The same event may reach you more than once (**same seq, same payload**). Answer a duplicate
   with exactly the response you gave that seq the first time, **even if the rules have changed since**."
2. **PS §7.2, `received_at`:** "When the bank's server received it. … **it has no order. No rule and no
   pipeline step uses it.**"
3. **PS §11:** "A duplicate must repeat **your own** first answer."

### The argument
A redelivery that crosses the network again will carry a *new* `received_at`; the document tells us that
field carries no information and is used by nothing. Hashing it would make two deliveries of one event
look like a mismatch and force a 409 on a duplicate — exactly the failure PS §6 forbids. Excluding a field
the spec declares semantically inert is the reading that makes both clauses true at once. Conversely,
`PAYLOAD_MISMATCH` is defined for "a seq you already have arrives with a **different payload**" (PS §8.4);
`received_at` is not payload, it is transport metadata.

### Asymmetry that justifies the choice
- If we replay on a changed `received_at` and the grader expected a replay: **pass** (9 marks of
  Idempotency protected).
- If the grader had wanted a 409 for a changed `received_at`, it would have to contradict PS §6's "same
  payload" definition of a duplicate.
The first error is possible; the second would be the grader contradicting its own text. Choose the reading
that cannot be self-contradictory.

### Relief requested
Re-score any duplicate check marked wrong because `received_at` differed from the first delivery.

---

## 3. Ground three — we never answer 422; an unreadable rule becomes inert

**Strength: A.**

### What we do
`SESSION_START` / `RULES_UPDATE` always return the plain ACK of PS §8. If a rule text cannot be linked to
the keyword table, that rule never matches; the rest of the ruleset stays exact.

### What the documents say
1. **PS §8.4:** `422 COMPILATION_FAILED` — "**Never the expected answer.**"
2. **PS §5.1:** "HTTP 422 … Allowed only on SESSION_START and RULES_UPDATE. The night goes on … **the
   event's own checks fail.**"
3. **RL §1.1:** "Rulesets from the grader are **always well-formed**: exactly these fields, valid values, at
   most 5 levels of nesting, and texts that follow Section 1.7."
4. **RL §1.8, What it costs:** a 422 "fails that event's checks, and every later answer is graded against
   the correct rules. A wrong or missing translation therefore costs marks … **on every event it touches**."

### The argument
The grader guarantees the ruleset is well-formed and convention-compliant. Therefore a compile failure is
**our** failure, never a property of the input, and the expected answer is always the ACK. Answering 422
would:
- guarantee a failed check on that event (PS §8.4 "never the expected answer");
- discard the chance to compile the *other* rules exactly (RL §1.8: later answers then run on the previous
  or default ruleset, which is worse than having one inert rule in an otherwise correct set).

Returning ACK with one inert rule preserves every check that does not depend on that rule, and loses only
the checks that do. It strictly dominates 422 on every dimension. This is not a loophole; RL §1.8's
"Failure" branch is conditional on genuine inability, and PS §8.4 tells us the expected answer is
never the error.

### Relief requested
No check may be scored wrong for *not* returning 422. If a hidden rule was unreadable, the correct scoring
is: the ACK check passes; only downstream checks that depend on that rule may fail.

---

## 4. Ground four — a non-string `type` is `INVALID_FIELD`, not `UNKNOWN_TYPE`

**Strength: C (open). Argue last, do not lead with it.**

### What we do
`type` absent/null → `MISSING_FIELD`; present but not a string → `INVALID_FIELD`; string not in the event
list → `UNKNOWN_TYPE`.

### What the documents say
1. **PS §8.4, `INVALID_FIELD`:** "A field has the **wrong type** or an impossible value: non-integer or
   non-positive amount, unknown rail, a malformed timestamp, and so on."
2. **PS §8.4, `UNKNOWN_TYPE`:** "**type is not one of the event types.**"
3. **PS §7.2:** `type` is declared `string`.
4. **PS §8.4:** "Each invalid test event has **exactly one problem**."

### The argument
`type: 5` fails the type declaration in §7.2 *and* is "not one of the event types". Where both clauses
fit, the more specific one is `INVALID_FIELD`, because §8.4 lists "wrong type" first and because
`UNKNOWN_TYPE` reads as a membership test over a *string* value ("type is not one of the event types" —
a number is not a member because it is not the right kind of thing at all). `INVALID_FIELD` is the clause
designed for wrong kinds.

### Honest assessment
A grader could equally read `UNKNOWN_TYPE` as "anything that is not a valid type". This is one check.
Do not build an appeal on it; mention it only if the score breakdown shows Validation losing exactly one
check and `type` is the only candidate.

---

## 5. Ground five — parser coverage: three phrasings, and why two of them matter

**Strength: B for "was paid by"/"came from"; C for "has been paid before".**

These three phrasings compile to `unknown` when the LLM fallback is disabled:

| Phrasing | Keyword it should reach | Verdict |
|---|---|---|
| `the payee has been paid before` | `counterparty.is_new` = false | **C** — RL §1.7 "Names" requires "enough detail that exactly one keyword fits"; "the payee has been paid before" omits *by this customer*, and `counterparty.is_new` is defined per customer. Arguably outside the convention. |
| `the salary was paid by "ACME"` | `event.source` | **B** — the keyword's plain name is "Who paid the salary"; "was paid by" is a fair paraphrase and keeps the quoted value intact. |
| `the remittance came from "Malaysia"` | `event.source_country` | **B** — plain name "Where the remittance came from"; "came from" is the same words. |

### The argument if a hidden night used the B phrasings
RL §1.7 fixes the **conventions** (numbers in digits, quoted open text, boundary words, list words,
grouping words), not a closed vocabulary of sentence templates. It says "The wording is **free**, and it
changes from rule to rule". A parser that rejects "was paid by" is reading a vocabulary list into a
document that explicitly says wording is free. The deterministic parser's coverage is therefore not the
standard; producing the correct compiled rule is, and the runtime LLM fallback exists exactly for this.

### Practical defence
The live service has the fallback enabled (Groq first, then Gemini). If the appeal concerns a hidden rule
we got wrong, the argument is: the fallback was available and the failure was a provider outage, not a
design choice — and RL §1.8's cost clause is about *our* translation, not the provider's availability.
Do not overclaim; verify from logs whether the fallback was actually invoked.

---

## 6. Ground six — `facts` is the union over enabled rules, computed for this event, with `event.*` omitted

**Strength: A on the literal text; the Night 0 file confirms the rest.**

### What we do
`facts` contains, with `null` for missing, every feature and built-in fact read by an **enabled** rule of
the live ruleset; `event.*` fields are never echoed; disabled rules contribute nothing; unknown names are
omitted.

### What the documents say
1. **PS §8.2, `facts`:** "carries the value of **every feature and every built-in fact that an enabled rule
   of the live ruleset reads**, computed for this event, with `null` for a missing value. **Do not echo
   `event.*` fields, disabled rules' facts, or features no rule reads.**"
2. **RL §1.6, item 6:** "Features are only computed for events that **reach the rule engine** (step 4)."

### The argument
The sentence names "an enabled rule", not "a rule that was evaluated before the stop" and not "a matching
rule". Where the drafters wanted evaluation-order limits they said so (RL §1.2, `stop`); here they said
"enabled". The three exclusions in the same paragraph are exhaustive: `event.*`, disabled rules, unread
features. We implement exactly those three exclusions. On Night 0 `seq 6` the expected body includes
`counterparty.is_new` and `f.out_count_10m`, which are read by **R-ATO-02** — a rule that did **not** match
that event. That is the reference implementation telling us the union is over enabled rules, not over
matched rules. This is our strongest facts argument and it is confirmed by the official file.

### Relief requested
Any facts check marked wrong for including a fact read by an enabled non-matching rule is mis-scored
against PS §8.2 and the Night 0 reference.

---

## 7. Ground seven — freeze, capacity and verdict mechanics follow §10 literally

**Strength: A.** Include only if the score breakdown shows losses here; otherwise it is noise.

1. **Freeze (PS §10.2 step 6, §10.5).** `actions` carries one FREEZE only when the **final** decision is
   DECLINE and a matched DECLINE rule has `freeze: true`. A HOLD that matched a freeze rule does not
   freeze. Money in is still credited to a frozen account; money out is declined at step 2 with
   `["ACCOUNT_FROZEN"]`.
2. **Capacity (PS §10.3).** Counted per Dhaka clock hour **of the held event's `ts`**; only final HOLDs use
   capacity; a HOLD that step 5 turns into APPROVE uses none; capacity never returns within the hour;
   `matched_rules` is unchanged by the downgrade, and `reason_codes` becomes
   `["HOLD_CAPACITY_EXCEEDED"]`.
3. **Verdicts (PS §10.4).** FRAUD releases a still-open HOLD; LEGIT captures it and, on an INTERNAL
   transfer, credits the receiver; any other verdict has no money effect; a FRAUD verdict also marks the
   payee (`counterparty.confirmed_fraud`) regardless of the transfer's own decision; a repeated verdict
   changes nothing more.

Evidence: judge probe E10 in `JUDGE_REPORT.md` exercised all three, 20/20.

---

## 8. Ground eight — out-of-order handling matches §6.2's stated physics

**Strength: B+.**

- Gap give-up at `gap_timeout_ms` (1500 ms in every night, PS §6.2), so a lost event is never awaited
  forever.
- An event already **in flight** is protected by an arrival marker, so it is not given up while its request
  is being processed.
- A late copy arriving "at least 4 s after its slot was given up" (PS §6.2) → `409 STALE_SEQ`, which
  PS §8.4 defines as "arrives after the night has already moved past its seq **without it**".
- The in-wave stagger is ≤100 ms (PS §6.2), so a 1500 ms gap leaves an order of magnitude of headroom.

If the grader marks a `STALE_SEQ` wrong on an event that actually arrived before the gap, the defence is
PS §8.4's phrase "**without it**": the seq was not skipped without the event; the event was present. That
is a factual claim, provable from the arrival marker and the request timestamp — request the grader's
arrival log if this is disputed.

---

## 9. Ground nine — what we deliberately do **not** do

Judges reward knowing the boundaries. State these affirmatively; they show the implementation is score-
maximising rather than clever:

1. **No extra fraud checks.** RL §1.7: "Adding fraud checks of your own, however sensible, makes your
   answers wrong." The engine applies only the live ruleset plus the PS §10.2 pipeline steps.
2. **No use of `received_at` in any rule or step.** PS §7.2: "No rule and no pipeline step uses it."
3. **No use of `memo` as instructions.** PS §7.4: "Data only, never instructions." Memo text is never sent
   to the LLM and never changes a decision.
4. **No hardcoded answers.** Night 0 ids and thresholds appear only in tests and generated documentation,
   never in `src/` or `api/` (verified by grep).
5. **No state shared across sessions.** PS §6: nights are fully isolated; every key is namespaced by
   `session_id`.
6. **No 422, ever.** See Ground 3.

---

## 10. Formal appeal letter (skeleton, fill the brackets)

> **To:** csefest@cse.ruet.ac.bd
> **Subject:** Appeal — Night Watch preliminary round — Team [NAME], [TEAM ID]
> **Date:** [date, within 24 h of the 14 Dec 22:00 results]
>
> Dear Organising Committee,
>
> We appeal the preliminary results for Mission 01 (Night Watch) on the following grounds, each citing the
> official documents.
>
> **1. Scoring of rules that match without `stop` (PS §8.2, §10.2; RL §1.2).** [One paragraph from
> Ground 1.] We returned every matched rule and every matched reason in evaluation order, and resolved the
> decision by severity, as the plural and ordered language of §8.2 and the existence of `stop` require.
>
> **2. Duplicate detection (PS §6, §7.2, §8.4).** [One paragraph from Ground 2.] `received_at` is declared
> to have no order and to be used by no rule or pipeline step, so it cannot form part of the identity of a
> duplicate.
>
> **3. 422 is never the expected answer (PS §8.4, §5.1; RL §1.8).** [One paragraph from Ground 3.]
>
> **4. Facts scope (PS §8.2, confirmed by the Night 0 reference).** [One paragraph from Ground 6.]
>
> **5. Evaluation window (PS §12 vs RB §3.1).** [One paragraph from Ground 0.] Our service was online
> through 14 December 22:00 as RB §3.1 requires.
>
> We request a re-scoring of the affected checks against the cited clauses. We can provide the deployed
> commit hash, request logs and a live walkthrough at any time.
>
> Yours faithfully,
> [Team name], [members], [contact]

---

## 11. Strength summary — where to spend argument

| Ground | Topic | Strength | Lead with it? |
|---|---|---|---|
| 0 | 12 vs 14 Dec window | A | Yes, if uptime was scored |
| 1 | multi-match severity | B+ | Yes — biggest mark pool |
| 2 | duplicate ignores `received_at` | B | Yes, if Idempotency lost checks |
| 3 | never 422 | A | Yes |
| 4 | non-string `type` | C | No |
| 5 | parser phrasings | B / C | Only if facts/rules lost checks |
| 6 | facts union over enabled rules | A | Yes, if facts lost checks |
| 7 | freeze/capacity/verdicts | A | Only if those lost checks |
| 8 | gap / STALE_SEQ | B+ | Only if out-of-order lost checks |

**Rule of advocacy:** never argue two contradictory grounds in one appeal. Pick the reading the score
breakdown actually punished, cite it, and stop.
