# 04 — Event and Notification Model (Proposed)

**Status:** Architectural proposal, not an implemented schema.

## Canonical event envelope

- `event_id`: internal immutable UUID.
- `origin`: `vtop | lms | vitol | room`.
- `source_event_id`: connector-scoped ID, or deterministic dedup key where unavailable. Never solely a mutable title/date.
- `owner_user_id`: private official event owner; null for room-shared events.
- `room_id`: for class-created event; absent for personal official source event.
- `kind`: `cat | fat | exam | seating | assignment | da | quiz | project | other`.
- `title`, `course_code`, `class_id`, optional `description`, optional `source_url` (sanitized/allowlisted).
- `starts_at`, `ends_at`, `due_at`, `reporting_at`, `exam_venue`, `seat_location`, `seat_number`, `timezone` (`Asia/Kolkata` for known campus-local times).
- `status`: `scheduled | moved | cancelled | completed | unknown`; never infer `cancelled` from failed scan.
- `provenance`: `official | student_created` (UI must show source label and verification timestamp).
- `source_seen_at`, `verified_at`, `source_revision`, `canonical_version`, `recorded_at`.
- `scan_completeness`: full vs partial at connector-run level, not merely per event.

Model time fields as optional, not zero/epoch when missing. Personal completion/mute/hide data belongs in a separate `user_event_preferences` table, not in canonical events.

## Change detection rules
1. Parse and validate upstream data into typed canonical events.
2. Match stable identity (source + owner/tenant + upstream ID or conservative compound key) independent of mutable dates.
3. Compare a **normalized, material-field** fingerprint, excluding sync time and HTML whitespace.
4. If changed, append `event_versions` and `event_changes` with exact field-level old/new values.
5. Create `notification_outbox` entries once per eligible user/change/channel preference.
6. Deliver with retry-safe, unique idempotency key; track success/failure and cancellation of future reminders.
7. Fetch failures / incomplete scans only update source status; they never generate event cancellations.

## Tricky cases
- Event first observed: 'newly detected' vs 'newly posted' (don't assert upstream publish time unless verified).
- Seat number initially absent then appears: `seating_published` not necessarily `exam_rescheduled`.
- Date moved but event title changed slightly: stable source ID avoids duplicate.
- Multiple sources show the same exam: consider linked cross-source representations with provenance, avoid aggressive merging based on title.
- Group-created event cancelled by authorized moderator: cancellation applies to members; personal muted reminder stays muted.
- Student marks an assignment completed: only that user's state changes.
- Closing time unavailable on VITOL: show opening time only and 'deadline not available'; don't make up a deadline.

## Notification examples (fictional)
- `BMAT101 CAT 2 moved: 26 Nov, 9:00 AM → 27 Nov, 2:00 PM`
- `Exam seating available for BMAT101: Room C-201`
- `New class deadline: BCSE101 project due Friday at 5:00 PM`
- `VITOL needs reconnection; last verified 19 Nov at 12:05 AM`

## Privacy and UX
Do not send seat numbers in lock-screen notifications by default; show a less sensitive 'seating updated' notice, with detail after authenticated app open. Let users opt into more detailed previews. Keep push subscriptions private to authenticated app identities.
