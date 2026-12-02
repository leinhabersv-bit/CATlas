# 16 — Open Questions, Strategic Decisions, and Stage 0 Gate Checklist

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Stage 0 Exit Gate & Approval Submission  
**Mandate:** Implementation freeze is strictly maintained. The agent MUST NOT proceed to Stage 1 scaffolding or coding until explicit user approval is granted on this document.

---

## 1. Numbered Strategic Decisions Requiring User Approval

### Decision 1: VTOP Synchronization Strategy (Attended vs Headless)
* **Context:** VTOP enforces a 6-character visual CAPTCHA on every web login and maintains short ~20-minute idle session timeouts. Reference scrapers bypassed this by storing raw student passwords and running a static bitmap OCR solver—a high-fragility security anti-pattern prohibited by our engineering guidelines.
* **Options:**
  * **Option 1A (Recommended): Attended / Client-Assisted Session Sync.** Students log in interactively via an embedded browser or companion helper when needed. Active session cookies are used ephemerally to ingest schedules. If the session expires, the app gracefully marks the source as "Needs Reconnect" without generating false alarms. Midnight sync runs only if the session is still valid.
  * **Option 1B: Headless Password Vault + Automated CAPTCHA Solver.** Encrypt student passwords server-side and run an automated OCR solver.
* **Recommendation:** **Option 1A.** Option 1B violates anti-bot policies, introduces severe password honey-pot risks, and breaks frequently when VTOP alters captcha styling.

---

### Decision 2: Institutional Permission & Legal / Policy Boundary
* **Context:** Scraping university portals without explicit institutional authorization can breach university IT usage guidelines, resulting in IP rate-limiting, WAF blacklisting, or student disciplinary action.
* **Options:**
  * **Option 2A (Recommended): Zero-Password Ethical Pilot.** Conduct the pilot as a client-side personal productivity assistant with conservative request budgets (max 2 concurrent requests, 2.5s jitter). Begin formal student outreach to university IT for official API/token access.
  * **Option 2B: Full Stealth Server Scraping.** Run multi-threaded proxy rotation to scrape VTOP aggressively.
* **Recommendation:** **Option 2A.** Ensures student safety, institutional compliance, and long-term viability.

---

### Decision 3: LMS / VITOL Credential Architecture
* **Context:** Moodle instances (LMS & VITOL) currently accept form logins with username/password.
* **Options:**
  * **Option 3A (Recommended): Token-First Discovery.** Test in Stage 2 whether VIT Moodle supports native Moodle Mobile WebService tokens (`tool_mobile`). If supported, exchange password for an opaque, revocable token once, immediately discarding the password.
  * **Option 3B: Ephemeral Browser Cookie Injection.** Student connects via browser session cookies, requiring periodic interactive refresh without storing passwords.
  * **Option 3C: Encrypted Server Vault.** Store encrypted Moodle passwords on server for automated background re-login.
* **Recommendation:** **Option 3A**, with fallback to **Option 3B**. Reject Option 3C.

---

### Decision 4: Infrastructure & Hosting Topology
* **Context:** Serverless platforms (Vercel) impose strict function timeouts (15–60s) and dynamic shared IPs, which can trigger university firewall bans during long scraper walks.
* **Options:**
  * **Option 4A (Recommended): Hybrid Deployment.** Next.js PWA hosted on Vercel for fast edge delivery; scraping ingestion engine hosted on a long-lived container (Fly.io / Render / AWS ECS) with a static egress proxy IP and Redis / BullMQ queue.
  * **Option 4B: Pure Serverless.** Everything on Vercel Serverless Functions + QStash.
* **Recommendation:** **Option 4A.** Guarantees predictable IP reputation, connection pooling, and immune to serverless timeout terminations.

---

### Decision 5: Push Notification Platform
* **Context:** PWA mobile push notifications require browser support and valid service worker registration.
* **Options:**
  * **Option 5A (Recommended): Native Web Push (VAPID).** Zero third-party dependency; supported on modern Android Chrome and iOS 16.4+ Safari (when added to Home Screen).
  * **Option 5B: Firebase Cloud Messaging (FCM).** Managed push gateway with cross-platform SDK.
* **Recommendation:** **Option 5A** for Stage 1 vertical slice, evaluating FCM for Stage 2 if iOS web push deliverability requires native fallbacks.

---

### Decision 6: Default Room Moderation Policy
* **Context:** Open posting in student rooms can lead to spam or conflicting deadlines.
* **Options:**
  * **Option 6A (Recommended): Approval Required by Default.** Any student can suggest a class deadline, but it requires approval from a designated Room Moderator or Owner before broadcasting to all classmates.
  * **Option 6B: Open Publishing by Default.** Any room member can publish directly.
* **Recommendation:** **Option 6A.** Protects students from exam date confusion while maintaining crowdsourced convenience.

---

## 2. Stage 0 Exit Gate Verification Checklist

| Criterion | Stage 0 Requirement | Audit Verification Evidence | Status |
|---|---|---|:---:|
| **Source Evidence Mapping** | Every major product feature mapped to verified source code paths or explicitly marked unverified. | Detailed in `docs/08_VERIFIED_SOURCE_AUDIT.md` across VTOP, LMS, VITOL, Login, and Push. | **PASSED** |
| **8 TS Uploads Verified** | Byte-identical verification against UniCC. | Confirmed 100% SHA-256 byte-match; zero independent or newer logic. | **PASSED** |
| **Unattended Sync Categorized** | Headless midnight sync categorized as feasible, requires live testing, or blocked. | Fully analyzed in `docs/09_AUTHENTICATION_FEASIBILITY.md`; VTOP headless login marked BLOCKED; LMS/VITOL marked High Risk/Unverified. | **PASSED** |
| **Safe Reconnection Design** | Reconnection fallback designed without CAPTCHA or OTP bypass. | Designed 3-tier attended session recovery model without storing university passwords. | **PASSED** |
| **False-Cancellation Safeguard** | No false-cancellation path from failed, partial, or timed-out upstream requests. | Formulated in `docs/11_SYNC_AND_CHANGE_DETECTION.md`: network/parse failures touch health status only; 3-strike rule before unconfirmed status. | **PASSED** |
| **Event Identity & Versioning** | Deterministic canonical ID, material diff hashing, and version increment rules. | Defined in `docs/11_SYNC_AND_CHANGE_DETECTION.md`: compound key hashing; field-level change ledger. | **PASSED** |
| **ERD & API Contracts** | Complete relational model and REST contracts specified. | Comprehensive ERD with 12 tables and endpoint schemas documented in `docs/10_ARCHITECTURE_AND_ERD.md`. | **PASSED** |
| **Room RBAC & Personal Opt-Out** | Role matrix and separation of shared cancellation vs personal mute/hide/complete. | Formulated in `docs/12_NOTIFICATIONS_AND_ROOMS.md` with strict owner/moderator/member permissions. | **PASSED** |
| **UI Wireframes & Accessibility** | Mobile-first screen layouts and WCAG 2.1 AA criteria defined. | Complete wireframes for 6 primary screens detailed in `docs/13_UI_UX_PLAN.md`. | **PASSED** |
| **Threat Model & Anti-Patterns** | STRIDE analysis and explicit countermeasures against reference repo flaws. | Thoroughly documented in `docs/14_SECURITY_THREAT_MODEL.md` (TLS restoration, no localStorage passwords). | **PASSED** |
| **Stage 1 Implementation Plan** | Realistic fixture-driven vertical slice without live university access. | Detailed 6-milestone roadmap specified in `docs/15_STAGE1_IMPLEMENTATION_PLAN.md`. | **PASSED** |
| **Implementation Freeze** | Zero application scaffolding, zero dependencies installed, zero credentials collected. | Verified: Only planning documentation authored in `docs/`. No production code written. | **PASSED** |

---

## 3. Mandatory Gate Stop

> [!IMPORTANT]
> **STAGE 0 COMPLETE — IMPLEMENTATION FREEZE REMAINS ACTIVE.**  
> All Stage 0 deliverables have been generated and cross-referenced with source code evidence. The next step is **Stage 1: Fixture-Driven Vertical Slice** (Milestones 1 through 6).
> 
> In compliance with project instructions, the agent now **STOPS** and awaits explicit approval from the user on Decisions 1 through 6 and the Stage 0 Gate Checklist before any application implementation begins.
