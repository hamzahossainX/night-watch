# LLM fallback benchmark (2026-12-10)

Script: `test/llm_bench.ts` (one provider+model per process). It sends the same request as
`callProvider` in `src/compile.ts` (temperature 0, `response_format: json_object`, same user message),
reads the SYSTEM template out of `src/compile.ts` at runtime (or `--prompt <file>`), applies the same
post-processing as `llmCompile` (validCond, scrubUnknown, freeze only on DECLINE) and the same exact
comparison as `test/parser_check.ts`. Sample: 40 cases evenly spaced over `test/parser_cases.json`
(indices 0, 3, 7, 10, ... 135), which covers features, event fields, built-ins, nesting, `not`, empty
lists, enum mapping and unknown facts. Latency is measured without the 3.5 s abort (hard cap 20 s) so
the true tail is visible; "> 3.5 s" counts calls that the production timeout would have cut.
Pacing: 1.5 s between calls on Groq, 3 s on Gemini; on 429 the script waits (retry-after) and retries once.

```
npx tsx --env-file=.env.local test/llm_bench.ts --provider groq --model qwen/qwen3.8-27b --verbose
npx tsx --env-file=.env.local test/llm_bench.ts --provider gemini --model gemini-flash-lite-latest --pace 3000 --prompt test/llm_system_v3.txt
```

## Results

Accuracy = exact match over all 40 cases (a failed HTTP call counts as wrong); "answered" = exact match
over calls that returned a response. Latency over answered calls.

| provider | model | prompt | accuracy | answered acc. | p50 | p95 | max | > 3.5 s | errors (429 / 503) | 429s retried |
|---|---|---|---|---|---|---|---|---|---|---|
| groq | qwen/qwen3.8-27b | src | 31/40 | 31/35 (89%) | 655 ms | 904 ms | 962 ms | 0 | 5 / 0 | 36 |
| groq | openai/gpt-oss-120b | src | 23/40 | 23/35 (66%) | 1213 ms | 2415 ms | 2688 ms | 0 | 5 / 0 | 34 |
| groq | openai/gpt-oss-20b | src | 18/40 | 18/29 (62%) | 968 ms | 1744 ms | 2584 ms | 0 | 11 / 0 | 36 |
| gemini | gemini-flash-latest | src | 0/40 | 0/0 | - | - | - | - | 17 / 23 | 22 |
| gemini | gemini-3.5-flash | src | 17/40 | 17/17 (100%) | 3775 ms | 9953 ms | 9953 ms | 11 | 17 / 6 | 21 |
| gemini | gemini-3-flash-preview | src | 16/40 | 16/16 (100%) | 3427 ms | 16436 ms | 16436 ms | 8 | 17 / 6 (+1 abort) | 22 |
| gemini | gemini-flash-lite-latest | src | 19/40 | 19/40 (48%) | 1038 ms | 2265 ms | 5320 ms | 1 | 0 / 0 | 2 |
| groq | openai/gpt-oss-120b | v2 | 31/40 | 31/37 (84%) | 1097 ms | 3396 ms | 5772 ms | 1 | 3 / 0 | 35 |
| gemini | gemini-flash-lite-latest | v2 | 32/40 | 32/36 (89%) | 1083 ms | 6766 ms | 7096 ms | 3 | 0 / 4 | 1 |
| groq | qwen/qwen3.8-27b | v3 (partial: first 13 of 40, stopped for time) | 13/13 | 13/13 (100%) | 584 ms | 1428 ms | 1428 ms | 0 | 0 / 0 | ~13 |
| gemini | gemini-flash-lite-latest | v3 | 32/40 | 32/33 (97%) | 1092 ms | 8237 ms | 9331 ms | 5 | 0 / 7 | 0 |

The partial qwen v3 run covers cases 0-42 of the sample, including #0 (the extra `event.type` leaf that
gpt-oss-120b got wrong on v2) and #3, #14, #17, #21 (single-leaf rules that flash-lite wrapped on src).
It was slow only because of the Groq TPM waits (about 25 s per case); the calls themselves took 0.5-1.4 s.
The single remaining flash-lite v3 error is `f.cust_account_age_days` for `event.customer.account_age_days`.

### Rate limits found (these dominate the decision)

- **Groq free tier: 8,000 tokens per minute per model, per organization.** The 429 bodies name the same
  organization for both keys, so the second key adds no capacity. One call is about 2.7k tokens (the
  keyword sheet is most of it), so the sustained rate is about 3 calls per minute per model. Every Groq
  run hit 429 on most calls and waited 2-23 s.
- **Gemini free tier: 20 requests per day per model per project** (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`,
  quotaValue 20) for gemini-3.5-flash and gemini-3-flash-preview; both keys were exhausted after 16-17
  answers. `gemini-flash-latest` (the current default in src/compile.ts) answered nothing: 23 x 503
  "high demand" and 17 x 429 quota. `gemini-flash-lite-latest` was the only Gemini model that kept
  answering (120 calls today with 0 quota errors, a few 503s).
- The big Gemini flash models are accurate on what they answer, but p50 is 3.4-3.8 s, so about half of
  their answers would be cut by the 3.5 s timeout anyway (they think by default).

## Recommendation

1. **Groq first, model `qwen/qwen3.8-27b`** (`GROQ_MODEL=qwen/qwen3.8-27b`). Best answered accuracy of the
   fast models (89% on the current prompt) and the fastest by far: p50 655 ms, p95 904 ms, max 962 ms,
   never near 3.5 s. gpt-oss-120b is second (84% with the v2 prompt) and 2x slower.
2. **Gemini second, model `gemini-flash-lite-latest`** (`GEMINI_MODEL=gemini-flash-lite-latest`). The only
   Gemini model with usable free quota today; with the improved prompt it matches qwen on accuracy
   (89% answered) but has a longer tail (p95 6.8 s, 3/40 over 3.5 s, occasional 503).
   Do not keep `gemini-flash-latest` as the default: 0/40 answered.
3. Chain order note: `llmCompile` currently starts at `rr++ % providers.length`, so it rotates the first
   provider across all four key entries (half the calls start on Gemini). For a real "Groq first" chain
   the start index should stay 0 (Groq keys, then Gemini keys). A Groq 429 already returns quickly
   (about 200 ms) and falls through to Gemini, which is the behaviour we want under the 8k TPM limit.
4. Volume: with ~3 Groq calls/min and a daily Gemini cap, the LLM must stay a rare fallback. The memo /
   store cache in `llmCompile` matters; the deterministic parser must carry the load.

## Prompt improvements

The wrong answers on the current SYSTEM prompt (all models) fall into a few groups:

- a single condition wrapped in `{"all":[...]}` (8 of 12 gpt-oss-120b errors, 8 of 21 flash-lite errors);
- event fields written without the `event.` prefix (`rail`, `merchant.country`, `entry_mode`,
  `counterparty.bank`), which scrubUnknown turns into `unknown:...`; the sheet lists the event field
  keys but never says what they mean in words;
- enum words left in lower case (`salaried` instead of `SALARIED`);
- an extra `event.type = TRANSFER` leaf for "a transfer to a payee they have never paid before"
  (expected: only `counterparty.is_new = true`);
- `"the number 113"` sent as the string `"113"`.

v2 (`test/llm_system_v2.txt`) adds: copy keys character for character including prefixes; a plain-words
gloss for every event field; the full list of enum codes and age bands; the rule "one condition is a bare
leaf, never wrapped"; decision/freeze/stop words; a second, single-leaf example. Result: gpt-oss-120b
23/40 -> 31/40, flash-lite 19/40 -> 32/40, with no latency cost on Groq (p50 1213 -> 1097 ms).

v3 (`test/llm_system_v3.txt`, recommended) = v2 plus two lines for the remaining errors: unquoted numbers stay numbers
even for ids, and "a transfer to a payee they have never paid before" is one `counterparty.is_new` leaf
("do not add conditions the text does not state"). Result: flash-lite 32/36 -> 32/33 answered (97%); qwen 13/13 on the part of the sample it finished.

Remaining errors after v2 that v3 does not address: invented feature names close to real ones
(`f.failed_logins_25m` for `f.failed_25m`, `f.out_count_60m` for `f.out_cnt_60m`), `f.` prefix on an
event field (`f.customer.account_age_days`), and "any one of an empty list of conditions" returned as a
leaf instead of `{"any":[]}`. A further line could cover the last one.

The exact v3 text is in `test/llm_system_v3.txt`; `${SHEET}` is replaced by the keyword sheet exactly as
in src/compile.ts. To adopt it, paste it into `SYSTEM` in src/compile.ts, keeping `${'${SHEET}'}` and
escaping each backslash as `\\`.

## New Gemini key (19:30)

Same script and 40-case sample, production SYSTEM prompt (v3, read from `src/compile.ts`), only the
**first** `GEMINI_API_KEYS` entry (`--key 0`, new flag), `--no-retry` (every request counts, a 429 is not
retried), 5 s between calls per model (12 req/min), models run in parallel (quotas are per model).
The bench stops a model early on a per-day quota 429. Groq: 10 calls only, 8 s apart, to avoid eating
the shared production budget.

```
npx tsx --env-file=.env.local test/llm_bench.ts --provider gemini --model gemini-3.5-flash-lite --key 0 --no-retry --pace 5000 --verbose
npx tsx --env-file=.env.local test/llm_bench.ts --provider groq --model qwen/qwen3.8-27b --no-retry --n 10 --pace 8000
```

### Probe (3 calls per model, real prompt, new key)

| model | result |
|---|---|
| gemini-3.8-flash, gemini-3.7-flash, gemini-3.6-flash | 429 on the first call: `GenerateRequestsPerDayPerProjectPerModel-FreeTier`, limit 20/day, already used up on this key's project (reset in about 18.5 h, after the deadline) |
| gemini-2.5-flash, gemini-2.5-flash-lite | 404 "no longer available to new users" |
| gemini-3.1-flash-lite | 3/3 503 "high demand" |
| gemini-3.5-flash-lite | 1 answered (2.1 s, correct), 2 x 503 |
| gemini-flash-lite-latest | 2 answered (1.6 s, 2.0 s, correct), 1 x 503 |

### 40-case results (v3 prompt)

Answered = exact match over calls that returned a response; latency over answered calls.

| provider | model | answered | exact-match acc. (all calls) | correct within 3.5 s | p50 | p95 | max | > 3.5 s | 429 / 503 |
|---|---|---|---|---|---|---|---|---|---|
| gemini | gemini-3.5-flash-lite | 30/40 | 30/30 answered (100%), 30/40 | 25/40 | 1375 ms | 8354 ms | 9088 ms | 5 | 8 / 2 |
| gemini | gemini-flash-lite-latest | 30/40 | 29/30 answered (97%), 29/40 | 22/40 | 1343 ms | 7931 ms | 8523 ms | 8 | 9 / 1 |
| gemini | gemini-3.1-flash-lite | 0/40 | - | 0/40 | - | - | - | - | 0 / 39 (+1 abort at 20 s) |
| groq | qwen/qwen3.8-27b (10 calls) | 4/10 | 4/4 answered (100%), 4/10 | 4/10 | 693 ms | 1282 ms | 1282 ms | 0 | 6 / 0 |

Notes:
- All Gemini 429s were **per-minute** (`GenerateRequestsPerMinutePerProjectPerModel-FreeTier`), not daily:
  at 12 req/min about 1 in 4 calls was refused, so the usable rate is about 10 req/min per model. No daily
  quota was hit on the two lite models (each took about 43 requests from this key today).
- The only wrong answer: flash-lite-latest #90 wrote `f.customer.segment` for `event.customer.segment`
  (same `f.`-prefix-on-event-field error as before).
- The Gemini tail is bimodal: an answer comes in under 3.5 s or after 4.6 s (most slow ones 6-9 s).
  Correct answers within 3.5 / 5 / 6 s: 3.5-flash-lite 25 / 25 / 25, flash-lite-latest 22 / 23 / 25.
  A longer per-call timeout buys almost nothing inside `llmCompile`'s 6 s overall deadline.
- Groq qwen is still the fastest and was correct on all 4 answers, but 6 of 10 calls got 429 even at 8 s
  pacing: the org limit is now 7,000 input tokens/min, a call is about 3,000 tokens, and other traffic was
  already using about 4,300. So Groq can carry about 2 calls/min; each 429 comes back in about 190 ms,
  so falling through to Gemini is cheap.

### Recommendation (19:30)

- Chain order: Groq `qwen/qwen3.8-27b` -> Gemini `gemini-3.5-flash-lite` -> Gemini `gemini-flash-lite-latest`,
  with the new key first in `GEMINI_API_KEYS` (as now).
  - `GROQ_MODELS=qwen/qwen3.8-27b` (drop `openai/gpt-oss-120b` from the chain: it was 66-84% on older
    prompts and would answer before the more accurate Gemini lites when qwen is rate limited).
  - `GEMINI_MODELS=gemini-3.5-flash-lite,gemini-flash-lite-latest`. 3.5-flash-lite is first because it
    was 30/30 correct with fewer slow answers (5 vs 8). Listing both doubles the Gemini per-minute budget,
    since the limit is per model.
  - Do not use gemini-3.6/3.7/3.8-flash (daily quota gone), gemini-3.1-flash-lite (503 all run) or
    gemini-2.5-* (404).
- Per-call timeout: **keep 3.5 s**. Raising it to 5 s would have saved 1 of 60 Gemini answers in this run;
  the slow answers take 6-9 s, which does not fit the 6 s overall deadline anyway. Cutting at 3.5 s and
  moving to the next model (separate quota, new chance of a fast answer) is the better use of the budget.
