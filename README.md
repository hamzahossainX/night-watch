# Night Watch

[![ci](https://github.com/hamzahossainX/night-watch/workflows/ci/badge.svg)](https://github.com/hamzahossainX/night-watch/actions)

A real-time fraud rule engine HTTP API for the BYTE CITY AI Hackathon, Mission 01 (RUET CSE Fest 2K27).

| | |
|---|---|
| Base URL | https://night-watch-kappa.vercel.app |
| Graded endpoints | `GET /health`, `POST /decide` |
| API reference (Swagger UI) | https://night-watch-kappa.vercel.app/swagger, spec in [openapi.yaml](openapi.yaml) |
| Team docs (live) | https://night-watch-kappa.vercel.app/docs |
| Curl for every test case | [docs/API_EXAMPLES.md](docs/API_EXAMPLES.md) |
| Deployed version | the commit tagged [`submission`](https://github.com/hamzahossainX/night-watch/releases/tag/submission) |

## How it works

Each `POST /decide` call carries one event of a night and returns one decision.

1. **Validate.** Every event is checked strictly against its type (PS §7, §8.4). The possible errors are `MALFORMED_JSON`, `MISSING_FIELD`, `INVALID_FIELD`, `UNKNOWN_TYPE`, `UNKNOWN_SESSION` and `UNKNOWN_ACCOUNT`.
2. **Compile rules.** `SESSION_START` and `RULES_UPDATE` carry rules written in English.
   - A deterministic parser (`src/parser.ts`) compiles each rule into the exact form in RL §1.7.
   - When a rule uses wording the parser cannot link, an LLM compiles it instead. The answer is checked against the keyword table and cached in Redis.
   - A rule nobody can read becomes a rule that never matches. The ruleset is never rejected.
3. **Order.** Events are processed strictly in `seq` order for each session.
   - An event that arrives early waits for the ones before it.
   - Once the night's `gap_timeout_ms` has passed, missing seqs are given up. A seq whose request has already arrived and is still in flight is never given up.
   - A duplicate replays the stored answer.
   - A different payload for a seq that is already used gets 409 `PAYLOAD_MISMATCH`. A seq that was given up gets 409 `STALE_SEQ`.
4. **Decide.** The pipeline follows PS §10.2:
   1. money in
   2. frozen account
   3. insufficient funds
   4. rule engine (priority, stop, default)
   5. HOLD capacity per Dhaka hour
   6. freeze
   7. ledger effects: holds reserve funds, verdicts capture or release them, and INTERNAL transfers credit the receiver.
5. **Facts.** Every `f.*` feature and built-in fact is computed from the night's history. Windows are inclusive, keys are per account, customer, card, device or payee, and a fact is `null` when its key is missing. Every fact read by an enabled rule is reported.

**State.** The night's state lives in Upstash Redis under a per-session lock, so stateless Vercel Functions can run concurrently.
- Saving the state and releasing the lock is a single Lua `EVAL`.
- Waiting requests poll a small per-seq response hash with a growing interval.
- Functions run in `iad1`, next to the database, with a Redis round trip of about 5 ms.

Diagrams of the system, the request flow and the bank pipeline are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Every interpretation of the spec we had to choose is recorded with its reason in [docs/DECISIONS.md](docs/DECISIONS.md).

## Project layout

| Path | Purpose |
|---|---|
| `api/decide.ts`, `api/health.ts` | graded endpoints (Vercel Functions) |
| `api/swagger.ts`, `api/openapi.ts`, `api/docs.ts`, `api/diag.ts` | API reference, team docs, store diagnostics |
| `src/validate.ts` | strict event validation |
| `src/parser.ts`, `src/compile.ts` | English rule to compiled rule (parser, LLM fallback) |
| `src/facts.ts` | feature table, fact values, condition evaluation |
| `src/engine.ts` | seq ordering, gap timeout, decision pipeline, ledger |
| `src/store.ts`, `src/handler.ts` | Redis or in-memory store with lock, request flow |
| `test/` | Night 0, team-written nights, rule paraphrase cases, LLM benchmark |
| `scripts/` | local server, doc generators, test generators, Redis session flush |
| `docs/` | plan, decisions, criteria, review, readiness, test results |

## Run locally

Requires Node.js 20 or later.

```bash
npm install
npm run dev        # http://localhost:8080 with an in-memory store
npm run check      # typecheck, all test nights, parser cases
npm run test:all   # same tests, and regenerates docs/TEST_CASES.md and docs/API_EXAMPLES.md
```

To run the same nights against a deployment:

```bash
BASE_URL=https://night-watch-kappa.vercel.app npx tsx test/run.ts
```

### Environment

| Variable | Purpose |
|---|---|
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL`, `KV_REST_API_TOKEN`) | Redis store; without them an in-memory store is used |
| `GROQ_API_KEYS`, `GEMINI_API_KEYS` | comma-separated keys for the LLM fallback |
| `GROQ_MODELS`, `GEMINI_MODELS` | model order override (default `qwen/qwen3.8-27b` and `gemini-3.5-flash-lite,gemini-flash-lite-latest`) |
| `LLM_DISABLED=1` | parser only |

Keys are never committed. They live in Vercel project settings and a local `.env.local`, which is ignored by git and by Vercel.

## Testing

- **Night replays.** `test/run.ts` replays nights in the official Night 0 format. It handles concurrent waves, delays and raw bodies, and checks status, decision, reasons, rules, actions, balance and facts. Results are in [docs/TEST_CASES.md](docs/TEST_CASES.md).
- **Parser paraphrases.** `test/parser_check.ts` compiles 136 differently worded rules and compares each with its exact expected rule.
- **LLM benchmark.** `test/llm_bench.ts` measures accuracy and latency per provider and model. Results are in [docs/LLM_BENCHMARK.md](docs/LLM_BENCHMARK.md).
- **CI.** GitHub Actions runs the typecheck and both suites on every push.

## AI tools used

- **Claude Code** wrote the code together with the team. Subagents with separate roles worked alongside it: spec specialist and test author, parser tester, judge and reviewer, adversarial tester, LLM benchmarker, docs and API-reference engineers, and a readiness auditor. Their outputs are in `docs/` and `test/`.
- **Groq** (`qwen/qwen3.8-27b`) and **Google Gemini** (`gemini-3.5-flash-lite`, `gemini-flash-lite-latest`) are called at runtime only as a fallback, to compile rule wording the parser does not recognise.

Event memo text is data. It is never sent to an LLM and never changes a decision.

## Credits

Open-source software used:
- [@upstash/redis](https://github.com/upstash/redis-js) (MIT)
- [marked](https://github.com/markedjs/marked) (MIT)
- [yaml](https://github.com/eemeli/yaml) (ISC)
- [Swagger UI](https://github.com/swagger-api/swagger-ui) (Apache-2.0)
- [TypeScript](https://github.com/microsoft/TypeScript) (Apache-2.0)
- [tsx](https://github.com/privatenumber/tsx) (MIT)

The service is hosted on Vercel and Upstash.

## License

[MIT](LICENSE)
