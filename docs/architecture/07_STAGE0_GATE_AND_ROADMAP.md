# 07 — Stage 0 Gate and Development Roadmap

## Work for Antigravity now — no app coding
1. Re-audit the two reference archives and the eight duplicate TypeScript uploads.
2. Produce a **source coverage matrix** listing stable data fields and actual source paths for each CAT/FAT/seating, LMS assignment, VITOL quiz and calendar feature.
3. Produce an **authentication feasibility matrix** including accepted proof vs unknown: how session refresh works, permission and rate policies, failure modes.
4. Draw a secure architecture diagram and critical sequences: scheduled sync, failed sync, changed seat, room event publication.
5. Specify normalized event schema, database tables and API contracts (no implementation).
6. Specify canonical identity, version diff, false-cancellation safeguards and deduplication keys.
7. Specify room RBAC, invite lifecycle, personal preferences and notification choice matrix.
8. Produce mobile-first screen map/wireframes: onboarding/connect sources, upcoming, calendar, change detail, inbox, room join/create/admin, settings/source health.
9. Produce threat model, operational budgets, alerts, permissions and test plan.
10. Record unresolved decisions with a proposed risk-ranked solution and evidence.

## Stage 0 approval criteria
- [ ] Every major product feature mapped to actual source evidence or explicitly marked unverified/needs new integration.
- [ ] Background sync for each source categorized as allowed/feasible, requires consented testing, or blocked.
- [ ] Reconnection fallback designed without CAPTCHA/OTP bypass.
- [ ] Clear security boundary and privacy/deletion policy planned.
- [ ] No false-cancellation path from failed/partial upstream requests.
- [ ] Verified timezone / event identity / status / seat change / reminder semantics.
- [ ] Testable DB schema + contracts and realistic worker budget specified.
- [ ] Room permission matrix and personal opt-out model approved.
- [ ] MVP screen flows and accessibility acceptance criteria approved.
- [ ] First vertical-slice acceptance tests ready.
- [ ] No production code created.

## After user approval — Stage 1 proposed vertical slice
Use **fictional fixtures only** initially:

(1) Import VTOP-style scheduled exam snapshot -> (2) save canonical event -> (3) import same exam with changed time/seat/venue -> (4) create field-level change -> (5) update calendar read API -> (6) create precisely one in-app alert -> (7) rerun with identical snapshot, zero new alerts -> (8) simulate source failure, no cancellation.

Only after these pass should we undertake authorized live connection testing, then real background scheduler, then classrooms, then broader device pushes and launch hardening. Parallelize UI only around stable API contracts.
