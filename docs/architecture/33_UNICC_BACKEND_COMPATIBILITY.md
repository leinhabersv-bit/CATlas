# UniCC backend compatibility review

Source: leinhabersv-bit/UniCC at 6edc31ed8c26fdce46f9a55a690b6496f9004e8e.
CATlas baseline: cf7233b6ea28ad62234481dd2fc51104f9f62e23.
UniCC is MIT-licensed; existing attribution is retained in third_party/UniCC-LICENSE.txt.

| UniCC source | CATlas implementation | Decision |
| --- | --- | --- |
| backend/src/routes/login/login.ts | src/connectors/vtop/vtopAuth.ts | Retain attended login and server-side cookies; improve verification of an inconclusive protected page using the second official page. |
| backend/src/routes/fetchTimeTable.ts | src/connectors/vtop/vtopConnector.ts and vtopParser.ts | Already implements the direct timetable operation with stronger registration checks. |
| backend/src/routes/schedule.ts | src/connectors/vtop/vtopConnector.ts and vtopParser.ts | Already implements the direct exam operation with legacy and current table layouts. |
| backend/src/routes/calendar.ts | src/connectors/vtop/academicCalendarConnector.ts | Already implements calendar retrieval and expanded semester month coverage. |
| backend/src/routes/FetchLMSdata.ts and FetchVitoldata.ts | src/connectors/moodle/ | Already implements official calendar/activity retrieval and personal matching. |
| backend/src/lib/clients/VTOPClient.ts | src/connectors/vtop/vtopAuth.ts | Do not import the disabled certificate validation. |
| backend/src/routes/login/solveCaptcha.ts and bitmaps.ts | Not imported | Retain the official attended CAPTCHA. |

No new dependency or public API is introduced. The recovery path performs no additional credential submission and does not continue past visible access denial, a student sign-in form or an interactive challenge. Cookies remain in the existing server-side flow. Added synthetic regression cases for the application shell and visible access denial.

Validation required before release: npm ci; npm run typecheck; npm test; npm run build; npm run test:connectors. No tests or live university sign-in were executed during this connector-only change.
