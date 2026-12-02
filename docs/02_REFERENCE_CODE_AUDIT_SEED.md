# 02 — Reference Code Audit (Seed, Source-Based)

**Verification status:** The findings here were established by static inspection of the user-supplied archives and individual .ts files. **Nothing has been tested against live VTOP/LMS/VITOL.** Antigravity must independently inspect referenced implementations and confirm.

## Supplied references
- `references/amazecc-api-main(1).zip`
- `references/UniCC-main(1).zip`
- Eight `references/additional-typescript/*(1).ts` files, all previously found byte-identical to UniCC backend route files (not newer versions).
- Prior technical audits in `references/reviews/` are orientation material only; verify claims against code.

## Relevant entry points to inspect

| Capability | Source paths | Confirmed from source | Open questions |
|---|---|---|---|
| VTOP CAT/FAT & seating | UniCC `backend/src/routes/schedule.ts`; AmazeCC `src/app/api/schedule/route.ts` | POSTs to `/vtop/examinations/doSearchExamScheduleForStudent`; parses exam-type groupings, course code/title, class ID, slot, date/session, reporting/exam time, venue, seat location/no. | Actual current VTOP HTML, valid sessions, other exam categories, cancellation markers, auth terms. |
| VTOP academic calendar | UniCC `backend/src/routes/calendar.ts`; AmazeCC `src/app/api/calendar/route.ts` | Parses semester calendar HTML into date-level items; UniCC only emits dates with recognized events. | Is CAT/FAT publish/modify surfaced there? Is event identity stable? |
| LMS events | UniCC `backend/src/routes/FetchLMSdata.ts` | Moodle password login; calendar scraping for assignment details/due dates. Next-month fetch block is commented out. | Which months and event types appear? Official Moodle API access? Token support? |
| VITOL events | UniCC `backend/src/routes/FetchVitoldata.ts`; AmazeCC `src/app/api/vitol-data/route.ts` | Moodle login and calendar scraping; current + next month in UniCC; returns event title/opening/completion info. | Quiz closing/due times, specific test type, all site variants, ongoing validity. |
| Session/login | UniCC `backend/src/routes/login.ts` (verify filename against archive); AmazeCC `src/app/api/login/route.ts` | VTOP cookie, CSRF and authorized ID used by schedule route; LMS/VITOL require raw password in the existing endpoints. | Can a consented unattended sync be legitimately supported? |
| Notifications | UniCC `backend/src/routes/` notifications modules, frontend service worker; AmazeCC `src/app/api/cron/reminders/route.ts` | Prior code contains push-notification-related infrastructure. | Authorization, durability, deduplication, fan-out semantics, PWA/device support. |

## Security anti-patterns not to carry forward
- University credentials in UniCC frontend browser localStorage.
- Disabled TLS certificate verification (`rejectUnauthorized: false`, process-wide env override) in referenced clients/routes.
- Caller-supplied user IDs used as authority without account ownership verification in some prior routes.
- Some UniCC notification refreshes overwrite user hidden flags; avoid by separating source facts from personal preferences.
- Large or unbounded external request fan-out and silent parser failures.

## Licensing
- UniCC archive has an MIT license. Review its terms if reusing any code.
- AmazeCC archive was found without an explicit LICENSE. Do **not** assume that code can be redistributed or copied into a new product. Treat its implementation as a reference unless permissions are obtained.

## Audit deliverables Antigravity must produce
1. Verified repo tree + exact dependency versions relevant to extraction.
2. Source contract tables for every required feature, with output samples/types but no live student data.
3. Authentication and session state diagrams per system (verified from code vs unverified live behavior).
4. Code to adapt, code to rewrite, and code to avoid, with reason and license status.
5. Fixture collection plan (anonymized HTML or synthetic fixtures) and parser failure tests.
6. Inventory of gaps for CAT/FAT, seat assignment, DA, quiz due times, published/cancelled status.
