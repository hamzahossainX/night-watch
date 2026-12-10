# Night Watch

A real-time fraud rule engine HTTP API for the BYTE CITY AI Hackathon, Mission 01 (RUET CSE Fest 2K27).

- **Base URL:** https://night-watch-kappa.vercel.app
- **Endpoints:** `GET /health` and `POST /decide`
- **Live team docs:** https://night-watch-kappa.vercel.app/docs (test cases and results, decisions, review)

## How it works

Each `POST /decide` call carries one event of a night and gets back one decision.

1. **Validate** the event strictly. Errors are `MALFORMED_JSON`, `MISSING_FIELD`, `INVALID_FIELD` and `UNKNOWN_TYPE` (PS §8.4).
2. **Compile rules.** `SESSION_START` and `RULES_UPDATE` carry rules written in English.
   - A deterministic parser (`src/parser.ts`) compiles each text into the exact rule form of RL §1.7.
   - If a text uses wording the parser does not know, an LLM fallback (Groq first, then Gemini) compiles it. The result is checked against the keyword table and cached.
   - A rule nobody can read becomes a rule that never matches. The night is never rejected with 422.
3. **Order.** Events are processed strictly in `seq` order, per session.
   - An event that arrives early waits for the earlier ones.
   - Once the night's `gap_timeout_ms` has passed, missing seqs are given up, except those whose request has already arrived and is still in flight.
   - Duplicates replay the stored answer. A different payload for a seq already used gets 409 `PAYLOAD_MISMATCH`; a seq that was given up gets 409 `STALE_SEQ`.
4. **Decide** following the pipeline in PS §10.2:
   1. money in
   2. frozen account
   3. insufficient funds
   4. rule engine (priority, stop, default)
   5. HOLD capacity per Dhaka hour
   6. freeze
   7. ledger effects (holds reserve, verdicts capture or release, INTERNAL transfers credit the receiver)
5. **Facts.** Every `f.*` feature and built-in fact is computed over the night's history: inclusive windows, keys per account, customer, card, device or payee, and null when the key is missing.

**State.** The whole night lives in Upstash Redis under a per-session lock, so the stateless Vercel Functions can run concurrently.
- Saving the state and releasing the lock happen in one Lua `EVAL` round trip.
- Requests that are waiting read only a small per-seq response hash.
- Functions run in `iad1`, next to the database (Redis round trip about 5 ms).

Every interpretation of the spec that we had to choose is recorded with its reason in [docs/DECISIONS.md](docs/DECISIONS.md).

## Stack

TypeScript on Vercel Functions (Node.js) and Upstash Redis (free tier). There is no framework; the only runtime dependency besides Redis is `marked`, used for the docs page.

| Path | What |
|---|---|
| `api/decide.ts`, `api/health.ts` | the two graded endpoints |
| `src/validate.ts` | strict event validation |
| `src/parser.ts`, `src/compile.ts` | English rule → compiled rule (parser + LLM fallback) |
| `src/facts.ts` | feature table, fact values, condition evaluation |
| `src/engine.ts` | seq ordering, gap timeout, pipeline, ledger |
| `src/store.ts`, `src/handler.ts` | Redis / memory store with lock, request flow |
| `test/` | Night 0 plus 18 team-written nights, 136 parser paraphrases |

## Run locally

```bash
npm install
npm run dev            # http://localhost:8080 (in-memory store)
npm run test:all       # all nights + parser cases, regenerates docs/TEST_CASES.md
BASE_URL=https://night-watch-kappa.vercel.app npm test   # same nights against the live service
```

The following environment variables are optional:
- `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`)
- `GROQ_API_KEYS` and `GEMINI_API_KEYS` (comma-separated)
- `LLM_DISABLED=1`

## AI tools used

- **Claude Code** wrote the code with the team. A group of subagents worked alongside it, each with its own role:
  - spec specialist and test author
  - parser tester
  - judge / reviewer
  - adversarial tester
  - LLM benchmarker
  - docs specialist

  Their outputs are in `docs/` and `test/`.
- **Groq** (`openai/gpt-oss-120b`) and **Google Gemini** are used at runtime only as a fallback to compile rule wording the deterministic parser does not recognise.

Event memo text is data. It is never sent to an LLM and never changes a decision.
