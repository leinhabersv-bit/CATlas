# CATlas change report (final revision)

## New changes in this revision

- Added a **no upcoming exams** dashboard state using the provided celebratory illustration.
  - Caption: **"There are no exams, Yay!"**
- Reduced **"Created by RITHIK SV"** visibility so it only appears on the landing page and settings page, not on every screen.
- Reworked the VTOP sign-in modal to use an **automatic UniCC-style CAPTCHA handling flow**.
  - Users now enter only registration number and password.
  - The UI no longer asks the user to manually read and type the CAPTCHA.
  - If VTOP blocks automation or requires an extra challenge, CATlas offers retry or directs the user to official VTOP.
- Refreshed the **intro overlay** for the CATlas name and cleaner product positioning.
- Updated help text to reflect the **automatic sign-in flow** instead of manual CAPTCHA instructions.
- Added supporting style updates for the new empty state, intro text and automatic sign-in status block.

## Connector and authentication intent

The codebase continues to use the previously adapted UniCC-style VTOP preparation and Moodle retrieval flow. This revision further simplifies the **user-facing authentication experience** without removing the internal session, timetable and source protections that CATlas still needs for accurate exam and assessment retrieval.

## Important limitation

This environment still does **not** allow a full dependency install or live university login verification. Therefore:

- I could not run a full production build.
- I could not test the final connector flow against real VTOP/LMS/VITOL sessions.
- The connector/authentication changes are implemented in source code, but **must be verified in a normal local/dev environment**.
