# 01 — Functional Scope and Acceptance (Seed)

**Status:** Proposed acceptance criteria derived from user requirements; review before Stage 1.

## P0 — Student and official sources
- Sign in to *the app* and configure source connections separately with explicit consent and disconnect controls.
- View a unified agenda/month/week calendar; filter by official source, room, course, CAT/FAT, DA/assignment, quiz, project, seating update.
- Official VTOP exam events can include type, course code/title, class ID, date, session, reporting time, exam time, venue, seat location, seat number; **only if supplied and successfully verified**.
- LMS events support course, title, deadline, completion state and source link where available.
- VITOL events support quiz/test title, opening time, closing/due time only when verified; avoid assuming closing time exists in current parser.
- Display last successful verification separately for each source; stale and partial results are visible.
- Historical changes are auditable and visually highlighted (e.g. exam date changed from X to Y).

### Acceptance: official event changes
1. Fixture A produces an event. First verified import creates the event but does not falsely claim it was rescheduled.
2. Fixture B changes its time/venue under the same stable source identity. Import produces one new version, one expected notification and an updated calendar item.
3. Import fixture B again yields **zero** further notifications.
4. A parser failure changes only sync status; the old calendar event remains present and is not cancelled.
5. The first reliable complete refresh may detect removed source items; do not call them cancelled without a source-confirmed cancellation or cautious, explicitly defined policy.

## P0 — Synchronization and notifications
- Design a server-side daily sync initiated at **00:00 Asia/Kolkata**, independent of an open browser; avoid promising all students complete at exactly midnight.
- Independent source status: synced, partial, authentication required, network fail, permission denied, rate limited, unverified.
- Queue with per-upstream throttling, fairness, bounded requests, jitter/backoff and no indefinite retries.
- Per-event reminder preferences; default timings are product decisions and must be user configurable.
- Generate in-app alerts and push notifications where consent and OS/browser support permit.
- Notify on new CAT/FAT timetable, reschedule, seating published/changed, assignment/quiz deadlines moved, confirmed cancellation, room-created changes and approaching deadlines.
- Deduplicate by (recipient, event, version, notification type/channel) or equivalent.
- Never publish student grades, source passwords or session tokens via notifications.

## P0 — Class rooms
- Owner creates class room, custom display name, purpose/section fields and invitation policy.
- Generate join URLs and scannable QR for opaque, revocable invite tokens; support expiration/join approval if chosen.
- Roles: owner, moderator, member. Posting modes: only owner/moderators; members submit for approval; all members post.
- Room event includes title, course, deadline/timezone, instructions/source context, creator, status and version/history.
- Pin, edit, unpin and cancel follow explicit permissions; event changes propagate to eligible members' calendars.
- Any member can independently mark done, mute reminders, or hide an event. Never alter another member's view.
- A student leaving a room loses access to room-only deadlines (unless preserving historical user-owned data is explicitly designed).

## Out of scope for MVP
Predictive marks/grades/CGPA, attendance calculations, class chat, university submissions, platform-specific native apps.

## Non-functional acceptance
Privacy isolation, server-side RBAC, opt-in notifications, a reproducible fixture-driven test suite, observability without secret logs, retryability, accessible mobile views, source rate-budget and operational incident handling.
