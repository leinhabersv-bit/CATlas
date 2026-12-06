# 03 — Sync Feasibility and Risks

**Scope:** Design hypothesis until institution policies and live permitted connection behavior are verified. An endpoint parser is not proof of unattended access.

| Source | Archived access pattern (source-backed) | What unattended midnight sync needs | Current verdict |
|---|---|---|---|
| VTOP | VTOP client; cookies + `_csrf` + `authorizedID` for exam schedule | Allowed refresh/token mechanism or re-login that does not bypass access protections; session expiry handling; rate budget | **Unverified / potentially blocked by interactive login** |
| LMS | Moodle login form with username + password, calendar page scraping | University-authorized API/service tokens or legally permitted secure login process; session management | **Unverified** |
| VITOL | Moodle login to selected VITOL site; session key, calendar AJAX | Source-specific site selection + allowed auth/token approach + event completeness | **Unverified** |

## Sync scheduler requirements
- Server starts batch at 00:00 IST (18:30 UTC on previous calendar day), subject to timezone-aware scheduler configuration. Stagger actual per-account jobs.
- Sync each connector independently and record start/end/status, items scanned, additions, changes, confirmed removals, errors and parser version.
- Bounded concurrency, quotas, exponential backoff and retry budgets; never trigger captcha-solving loops or burst login attempts.
- Optional higher-frequency checks for imminent exams **only** if permissions/limits allow. Maintain operational switches to disable a source or slow rates immediately.
- An authenticated connection failure should produce a **reconnect account** prompt; do not keep guessing/bypassing auth.
- A partial response is not a source-wide authoritative full snapshot.

## Snapshot integrity
- For each source, store (connector, owner, scan window, last successful complete scan timestamp, source identity, event snapshot hash, parsed version).
- No deletion from an incomplete scan. Preserve last verified events as stale when fetch fails.
- Parse timezones explicitly; treat unknown/local times as unresolved, not midnight by default.
- Detect riskier changes (exam moved earlier, venue/seat changed) and prioritize notifications.

## Questions requiring Stage 0 research
1. Are students allowed to use third-party background synchronization with VTOP/LMS/VITOL? Under which terms/rate limits?
2. Can each platform supply an authorized token or durable refreshable session, rather than storing raw university passwords?
3. Which sources contain official CAT, FAT, sitting details, DA due times and EVS quizzes? Are dates distributed across multiple screens?
4. Is VITOL an individual Moodle instance per class/site? How can the correct one be selected?
5. What happens on published change/cancellation? Are stable upstream event IDs available?
6. What is a feasible workload for initial pilot (e.g. 10 students), before scale-up?

## Launch policy
A reliable sync must be proven per source with consented, compliant testing before calling it automated. Where unattended sync is infeasible, offer manual connection/refresh and explain the limitation clearly.
