# Night Watch — build plan (Mission 01, 10 Dec 2026, 18:00–22:00 BST)

## What we build
One HTTPS service: `GET /health` → `{"status":"ok"}`; `POST /decide` → one event in, one decision out (PS §5).

## Team
| Role | Who | Job |
|------|-----|-----|
| Lead / guide | Claude (main session) | Architecture, core code, resolves disagreements, owns `DECISIONS.md` |
| Spec specialist + test author | subagent | Knows the PDFs; writes `docs/CRITERIA.md` and spec-derived test nights in `test/cases/` |
| Parser tester | subagent | Writes paraphrased rule texts with their exact compiled rule, runs them against `src/parser.ts`, reports misses |
| Judge | subagent | Reviews code against the spec, argues every OPEN decision, returns findings ranked by marks at risk |

Rules for everyone: the spec text decides; every decision or disagreement goes into `docs/DECISIONS.md`; no co-author lines in commits.

## Timeline
| Time | Milestone |
|------|-----------|
| 18:30 | Engine, validation, features, parser v1 written |
| 19:15 | Redis store + Vercel handlers; Night 0 passes locally |
| 20:15 | Agent test cases pass; judge findings fixed |
| 20:45 | Deployed on Vercel; Night 0 passes against the live URL |
| 21:30 | README, explanation video |
| 21:50 | Submit form. No pushes after 22:00 (Vercel redeploys on push) |

## Scoring dimensions to protect (PS §11)
Facts 18 · Rule engine 14 · Concurrency 12 · Out-of-order 12 · Taka 12 · Ledger 10 · Idempotency 9 · Validation 7 · Isolation 6.
