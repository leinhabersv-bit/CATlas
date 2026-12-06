# 06 — Architecture Candidates and Decision Log

**Status:** No implementation choice is final until Stage 0 research.

## Proposed logical components
- **Next.js web/PWA**: app account, calendar, source connection state, rooms, notification preferences and inbox.
- **Application API**: securely validates user/room membership, enforces write permissions, serves canonical events and room data.
- **Source connectors**: isolated VTOP, LMS, VITOL adapters with typed outputs and explicit error/status classes.
- **Durable scheduler + job queue**: starts midnight IST batch; manages account jobs, retries, throttling, per-source failover.
- **Event normalizer + version engine**: stable identity, normalized diff and confidence checks.
- **Notification outbox + delivery workers**: consent-aware delivery with idempotency and measurable outcomes.
- **PostgreSQL**: users, connections metadata, events, versions, rooms, preferences, sync jobs, alerts, push subscriptions. Sensitive token storage must be separately designed.

## Candidate stack for evaluation
TypeScript, Next.js, Tailwind, shadcn/ui, PostgreSQL, Supabase Auth and a managed scheduler/queue if operating constraints fit. Compare serverless job limits, cost, connection handling, observability and sensitive token storage. Use a long-lived worker for upstream scraping if provider timeouts/anti-abuse behavior make serverless unsuitable.

## ADR seeds to resolve
1. App auth + VTOP/Moodle source linkage: account identity and server-side ownership, allowed credential/token approaches.
2. Data model: per-student official events vs normalized shared events with personal overlays.
3. Queue and schedule: exactly how 00:00 IST start, work budgets and failure recovery function.
4. Notification channels: Web Push requirements, in-app inbox, optional email fallback and device limitations.
5. Source normalization: VTOP exam type & seat detail, LMS DA due, VITOL quiz open/due.
6. Class room model: memberships, invites, posting policy, moderation and revocation.
7. Retention/deletion: student disconnect, account deletion, source snapshot TTL and incident response.
8. Hosting, data residency, institutional permission and cost at realistic pilot scale.

## Boundary
No live API or parser behavior can be asserted from archived code alone. No attempt to bypass protected logins should be proposed.
