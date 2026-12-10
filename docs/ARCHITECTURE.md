# Architecture

Night Watch is one stateless HTTP service on Vercel Functions (region `iad1`). Every night's state lives in Upstash Redis (`us-east-1`, about 5 ms away). There is no other moving part.

## 1. System context

```mermaid
flowchart LR
    G([Grader]) -- "GET /health<br/>POST /decide" --> V

    subgraph V["Vercel Functions · iad1 · Node.js"]
        direction TB
        H["api/health.ts"]
        D["api/decide.ts"]
        X["api/docs · swagger · diag<br/>(not graded)"]
    end

    D <-- "lock · night state · responses<br/>arrival markers (Lua EVAL)" --> R[("Upstash Redis<br/>us-east-1")]
    D -. "only for rule wording the<br/>parser cannot read" .-> L["LLM fallback<br/>Groq → Gemini<br/>(key rotation, 6 s budget)"]
    L -. "compiled rule cached<br/>nw:kv:llm:&lt;sha256&gt;" .-> R
```

## 2. One `/decide` request

```mermaid
flowchart TD
    A["POST /decide"] --> B{"Valid JSON<br/>and schema?<br/><i>validate.ts</i>"}
    B -- no --> E400["400 + exact error code<br/>MALFORMED_JSON · MISSING_FIELD · …"]
    B -- yes --> M["Record arrival marker<br/>nw:arr:&lt;sid&gt; seq → now"]
    M --> C{"SESSION_START or<br/>RULES_UPDATE?"}
    C -- yes --> P["Compile English rules<br/><i>parser.ts</i> → LLM only if needed<br/><i>compile.ts</i>"]
    C -- no --> K
    P --> K["Take per-night lock<br/>SET NX PX"]
    K --> Q{"Duplicate seq?"}
    Q -- "same payload" --> REP["Replay the first answer"]
    Q -- "changed payload" --> E409["409 PAYLOAD_MISMATCH"]
    Q -- "seq already given up" --> STALE["409 STALE_SEQ"]
    Q -- new --> AD["admit → drain in seq order<br/><i>engine.ts</i>"]
    AD --> S["Save state + unlock<br/>in one Lua EVAL"]
    S --> W{"My seq<br/>decided?"}
    W -- yes --> OK["200 decision"]
    W -- "no: waiting for an earlier seq" --> POLL["Poll response hash<br/>25 → 150 ms backoff"]
    POLL --> T{"Earlier seq still missing after<br/>gap_timeout + 2 s, and not in flight?"}
    T -- yes --> GIVE["Give it up, drain the rest"] --> OK
    T -- no --> POLL
```

## 3. The bank pipeline for one money event (PS §10.2)

```mermaid
flowchart LR
    I["Money event<br/>in seq order"] --> F["Facts and features<br/><i>facts.ts</i><br/>windows over tonight's history"]
    F --> S1{"Money in?"}
    S1 -- yes --> AP["APPROVE<br/>credit balance"]
    S1 -- no --> S2{"Account<br/>frozen?"}
    S2 -- yes --> DF["DECLINE<br/>ACCOUNT_FROZEN"]
    S2 -- no --> S3{"Enough<br/>funds?"}
    S3 -- no --> DI["DECLINE<br/>INSUFFICIENT_FUNDS"]
    S3 -- yes --> RE["Rule engine<br/>priority → id · stop · default<br/>most severe decision wins"]
    RE --> S5{"HOLD over this Dhaka<br/>hour's capacity?"}
    S5 -- yes --> HC["DECLINE<br/>HOLD_CAPACITY_EXCEEDED"]
    S5 -- no --> FR["FREEZE action<br/>if a matched rule says so"]
    FR --> LG["Ledger<br/>debit · reserve hold · INTERNAL credit"]
    LG --> OUT["decision · reason_codes · matched_rules<br/>actions · balance_after · facts"]
```

Analyst verdicts later capture a hold (FRAUD → the money stays out) or release it (LEGIT → the money goes back).

## 4. Code map

| Layer | File | Responsibility |
|---|---|---|
| HTTP | `api/decide.ts`, `api/health.ts` | Thin adapters: method check, 500 on unexpected errors |
| Orchestration | `src/handler.ts` | Validate → arrival marker → compile → lock → admit → wait |
| Validation | `src/validate.ts` | Strict schema for all 15 event types, exact error codes |
| Rules | `src/parser.ts`, `src/compile.ts` | Deterministic English → JSON rule; LLM fallback with failover and cache |
| Domain | `src/engine.ts`, `src/facts.ts` | Ordering, gap timeout, pipeline, ledger; every fact and feature |
| Storage | `src/store.ts` | `RedisStore` (production), `MemoryStore` (tests); lock, Lua save-and-unlock |

## 5. Design principles

- **Single source of truth.** All night state lives in Redis behind one lock per session, so any instance can serve any request.
- **Deterministic first.** The parser handles the spec's wording conventions; the LLM is only a fallback and its output is checked against the keyword table.
- **Prompt-injection safe.** Customer `memo` text is data. It is never sent to an LLM.
- **Every ambiguity is decided once.** See [DECISIONS.md](DECISIONS.md) (D1–D30).
- **Tested end to end.** 27 replay nights (479 deliveries) and 288 parser cases run in CI and against the live URL.
