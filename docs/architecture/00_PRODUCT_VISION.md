# 00 — Product Vision (Seed)

**Status:** User-defined requirements; architecture decisions pending.

## Problem
Students juggle several sources for CAT/FAT exam schedules, exam seating, VITOL quizzes, LMS assignments / DA, and additional deadlines posted informally in class. Updates may go unnoticed. Students need one view and trustworthy notices of actual changes.

## North star
**Never miss a verified academic change or class-created deadline, without sending false alarms.**

## Target
Initial deployment target: students at VIT Chennai. Browser-first, mobile-first, installable PWA. App-store native applications are not an MVP dependency.

## Product principles
1. **Trust:** Label VTOP / LMS / VITOL vs student-created sources distinctly. Provide last successful verification times.
2. **Change awareness:** Tell students *what changed*, not just that an account synced.
3. **Graceful failure:** A university outage or expired session is visible; old verified data remains readable and is flagged as stale.
4. **Choice:** Per-event completion/mute/hide is private; shared room changes follow explicit permissions.
5. **No extra academic math:** No CGPA / grade prediction / analytics in the initial release.
6. **Privacy by default:** Minimum student data, consented upstream connections, secure isolation.

## Product journeys
- A student connects eligible academic accounts, sees upcoming deadlines and the last verification status per source.
- A CAT date or seat number is updated upstream; on confirmed re-sync, the student sees old vs new and receives their configured alert.
- A class representative creates a room and invites classmates with a link or QR; moderators approve internal project deadlines.
- A student finishes the project and hides or silences their own reminder without impacting others.
- A room owner cancels a shared event; every member sees cancellation state and scheduled reminders stop.

## Success targets (to validate)
- Zero notifications caused solely by failed/partial syncs.
- No event delivered twice for the same version and notification kind.
- Users can identify official vs class-created information at a glance.
- Sync source health and last verified time are always visible.

## Blocking unknowns
Institutional permission, stable VTOP/Moodle authentication in unattended workers, current endpoint/HTML shape, campus-wide sync request quotas, notification platform permission behavior.
