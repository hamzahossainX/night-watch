# Pre-submit checklist — Night Watch

**Hard deadline: 10 Dec 2026, 22:00 BST.** PS §12: "Submissions lock. The form (base URL, GitHub
repository, explanation video) closes. **No redeploys or commits after this.**" RB §3.1: "Submissions
after the end of the six-hour build window will not be considered **under any circumstances**."

Tick every box in order. Anything marked **FAIL** or **VERIFY** at 21:30 is the only thing that matters.

---

## A. Current state (verified 19:45 BST)

| # | Item | Required by | Status | Evidence |
|---|---|---|---|---|
| A1 | Public HTTPS base URL, alive | RB §3.1, PS §5 | **PASS** | `https://night-watch-kappa.vercel.app` |
| A2 | `GET /health` → 200 `{"status":"ok"}` | PS §5, §12 | **PASS** | 200 in 0.43 s |
| A3 | `POST /decide` correct on Night 0 | PS §14 | **PASS** | 7/7 exact, live |
| A4 | Full suite passes live | PS §11 | **PASS** | 479/479 against the live URL |
| A5 | Repo contains all project code | RB §3.1 | **PASS** | 20 commits, first at 18:33 (after 18:00 reveal) |
| A6 | Repo **public or shared with organiser** | RB §4.1, PS §13.2 | **FAIL** | anonymous API → 404 |
| A7 | **Commit hash of the deployed version** recorded | RB §3.1 | **FAIL** | absent from README, `/diag`, docs |
| A8 | **Explanation video** | PS §13.3, PS §11.2 | **FAIL** | none |
| A9 | README: setup, tech stack, AI tools, credits | RB §3.1, §4.1 | **PASS** | "AI tools used", "Credits", setup, stack |
| A10 | No secrets in git history | RB §2 / conduct | **PASS** | scan for `gsk_`, `AIza`, `sk-`, Upstash URL/token → none |
| A11 | `.env*` ignored, not deployed | — | **PASS** | `.gitignore`, `.vercelignore` |
| A12 | CI green on push | RB §4.1 ("commit regularly") | **PASS** | `.github/workflows/ci.yml` runs typecheck + both suites |
| A13 | No hardcoded Night 0 answers in `src/`/`api/` | PS §14 | **PASS** | grep found none |
| A14 | Redis quota sufficient for 48 h | PS §12 (uptime, enforced) | **VERIFY** | `/diag` shows Redis; plan unknown |
| A15 | Public session state flushed | PS §6 (fresh ids) | **TODO** | `scripts/flush-sessions.ts` exists |
| A16 | Service stays online to 14 Dec 22:00 | RB §3.1 (PS §12 says 12 Dec) | **TODO** | monitor |

A6, A7, A8 are the entire gap between the current submission and a valid one.

---

## B. Fix list, in execution order

### B1. Freeze source (do this first: ~2 minutes)
```bash
cd night-watch
git status --short          # must be empty except the three judge .md files
git log -1 --format='%H %ad %s' --date=iso
```
- [ ] No further edits to `src/`, `api/`, `vercel.json`, `package.json`.
- [ ] Decide on the three judge files (`docs/JUDGE_REPORT.md`, `docs/APPEALS.md`,
      `docs/PRE_SUBMIT_CHECKLIST.md`): commit them or delete them. Either is fine; leaving them
      uncommitted is not, because an uncommitted tree cannot be reproduced from the submitted SHA.

Rationale: every source change after the last verification invalidates the 479/479 result and forces a
new deploy — the single most common way good submissions lose everything.

### B2. Make the repository visible (5 minutes)
- [ ] GitHub → repo → **Settings → General → Danger Zone → Change visibility → Public**, **or**
- [ ] **Settings → Collaborators → Add people** → invite the organiser's GitHub account (PS §13.2:
      "public or shared with the organizer GitHub account").

Verify from a logged-out browser or a clean token:
```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  https://api.github.com/repos/hamzahossainX/night-watch     # expect 200
```
RB §4.1 permits publicising *after* the deadline, but PS §13 asks for it at submission, and a private repo
blocks the originality review in RB §3.1. Do it now.

### B3. Deploy, then record the deployed SHA (10 minutes)
Order matters: **deploy first, record second.** Recording a SHA before the final redeploy records the wrong
version.

```bash
git rev-parse HEAD            # note the full 40-char SHA
# if the three judge docs are to ship, commit them first, then redeploy
git push origin main          # note: this project is not Git-connected; deploys happen only via `vercel deploy --prod`
# wait for the deployment to report Ready, then:
curl -s -o /dev/null -w '%{http_code}\n' https://night-watch-kappa.vercel.app/health
curl -s https://night-watch-kappa.vercel.app/diag
```
- [ ] Full SHA copied into the submission form.
- [ ] Full SHA added to `README.md` (a one-line "Deployed commit" row in the table), then commit
      **that** and confirm the deployment still reports Ready. If that commit is the last one, the
      recorded SHA must be the *new* HEAD.
- [ ] Ideally expose the SHA on `/diag` so a reviewer can verify it without GitHub. If that requires a
      code change, skip it — do not deploy new logic this late.

Never submit a short SHA that could be ambiguous; use all 40 characters.

### B4. Record the explanation video (20–30 minutes)
PS §13.3: "An explanation video of your solution. It is used only to break ties." PS §11.2: tie-break #3.
No slides required (RB §7.1).

- [ ] 2–4 minutes, screen recording, voice-over.
- [ ] Show `/health` returning 200.
- [ ] Replay Night 0 `seq 6` and point at `HOLD`, `balance_after 65000`, and the four facts.
- [ ] Show the 30-request burst producing 30 correct balances.
- [ ] Explain in 30 seconds: deterministic parser → LLM fallback → keyword table; Redis lock per session;
      arrival markers + gap give-up.
- [ ] Upload unlisted to YouTube/Drive; check the link works in a private browser window.
- [ ] Put the link in the submission form.

### B5. Flush public state and smoke-test (5 minutes)
```bash
npx tsx scripts/flush-sessions.ts        # deletes nw:* keys for public nights (e.g. S-014)
curl -s https://night-watch-kappa.vercel.app/health
curl -s -X POST https://night-watch-kappa.vercel.app/decide \
  -H 'content-type: application/json' --data '{'
# expect 400 MALFORMED_JSON
```
- [ ] No `nw:*` residue for `S-014` or any public night.
- [ ] Health 200.
- [ ] One clean session ends with `SESSION_END` → ACK.

### B6. Confirm Redis headroom (10 minutes)
- [ ] Upstash console → usage → daily command limit and current usage.
- [ ] Estimate: each `/decide` costs roughly 3–6 Redis commands (lock, read, write, resp hash, unlock);
      a grading night of ~N events costs ~5N. Multiply by the expected number of nights and 48 hours.
- [ ] If the free tier's daily cap is below ~1 M commands, upgrade for the evaluation window.
- [ ] Know what happens when the quota is hit: `/health` stays 200 and `/decide` fails. That is the
      worst possible failure mode because the grader sees a healthy service and scores zeros.

### B7. Submit (before 21:45, not 21:59)
Fill the official form with exactly four things:
1. [ ] Base URL: `https://night-watch-kappa.vercel.app`
2. [ ] GitHub repo: `https://github.com/hamzahossainX/night-watch` (public or shared)
3. [ ] Commit hash: 40 characters, of the **deployed** version
4. [ ] Video link (unlisted is fine; must open for a reviewer)

- [ ] Screenshot the submitted form (evidence of on-time submission).
- [ ] Do not edit the form after submitting unless correcting an error, and note the time of any edit.

### B8. After 22:00 — freeze the deployment
- [ ] **No redeploys, no commits, no env-var changes** until 14 Dec 22:00 (RB §3.1, PS §12).
- [ ] Platform restarts, cold starts and autoscaling are not "changing the deployment"; a manual redeploy
      or a config/env change is.
- [ ] Set an uptime monitor on `/health` (and, better, a `/decide` smoke call every 15 min, since `/health`
      cannot detect a dead Redis).
- [ ] Keep the site up to **14 Dec 22:00** — RB §3.1. PS §12 says 12 Dec; the longer obligation wins and
      costs nothing but uptime.

---

## C. Timeline from 19:45

| Time | Task | Owner |
|---|---|---|
| 19:45 | Freeze source; decide on judge docs (B1) | |
| 19:55 | Repo public / organiser invited (B2) | |
| 20:10 | Deploy, record SHA in form + README (B3) | |
| 20:20 | Record and upload video (B4) | |
| 20:50 | Flush sessions + smoke tests (B5) | |
| 21:05 | Redis quota check / upgrade (B6) | |
| 21:20 | Final live suite: `BASE_URL=... npx tsx test/run.ts` | |
| 21:40 | Submit the form, screenshot it (B7) | |
| 21:50 | Confirm nothing else is pending | |
| 22:00 | **LOCK** — no commits, no redeploys | |

---

## D. Things that are already right (do not touch them)

These were verified and should not be "improved" in the last two hours:

- `GET /health` is a constant 200 — exactly what PS §5 asks, and immune to Redis failure. Do not make it
  depend on the store; that would turn a degraded night into a failed readiness check.
- `POST /decide` returns 400/409 with `{ "error": CODE }` and nothing else. PS §8.4 grades status **and**
  code; extra fields are ignored, but the shape is already exact.
- Duplicate replay uses the stored response, not a recomputation — so a duplicate after `RULES_UPDATE`
  repeats the first answer, as PS §6 requires.
- `facts` excludes `event.*`, disabled rules and unread features, and emits `null` for missing values —
  PS §8.2 exactly, confirmed by Night 0 `seq 6`.
- The engine never adds its own fraud checks (RL §1.7: "Adding fraud checks of your own … makes your
  answers wrong").
- Freeze only fires on a final DECLINE with a matched `freeze: true` rule (PS §10.2 step 6), not on HOLD.
- Capacity is keyed to the held event's Dhaka hour and never refunds within the hour (PS §10.3).
- Secrets are ignored and absent from history.

---

## E. Failure modes to watch for in the last hour

| Symptom | Likely cause | Immediate action |
|---|---|---|
| `/health` 200 but `/decide` 500 | Redis quota / network | Upgrade plan; check Upstash console |
| `/decide` slow (>2 s) | LLM fallback invoked, provider slow | Accept — do not disable the fallback this late |
| 409 `STALE_SEQ` on events that were sent | gap give-up under a slow burst | Do not change the gap; it is fixed at 1500 ms by PS §6.2 |
| 400 on a valid-looking event | over-strict validation | Do not "fix" without a failing documented case |
| Deployment reports "Ready" but old behaviour | build cache | Redeploy **before** recording the SHA, never after 22:00 |
| Repo still 404 for anonymous users | private | Settings → visibility → Public (B2) |

---

## F. Sign-off

- [ ] Source frozen at commit `________________________________`
- [ ] Repository public/shared: `curl` returns 200
- [ ] Deployed SHA recorded in form and README
- [ ] Video uploaded and link opens in a private window
- [ ] Sessions flushed, health 200, malformed body → 400
- [ ] Live suite passes: `______/479`
- [ ] Redis quota confirmed for 48 h
- [ ] Form submitted at `________` (screenshot saved)
- [ ] No commits or redeploys after 22:00

*Prepared by the independent judge, 10 Dec 2026, 19:45 BST. No project code was modified.*
