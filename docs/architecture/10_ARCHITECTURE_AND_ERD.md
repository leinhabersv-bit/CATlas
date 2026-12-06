# 10 — System Architecture, Data Model, and ERD

**Project:** Exam Tracker (VIT Chennai)  
**Status:** Architectural Specification (Stage 0)  
**Engineering Discipline:** Strict separation of concerns (UI, Business Logic/Domain, Persistence, External Ingestion), server-side authorization on all routes, idempotent event versioning.

---

## 1. System Architecture Overview

```mermaid
flowchart TD
    subgraph ClientLayer["Client Layer (PWA / Mobile Web)"]
        UI["Next.js React UI / Tailwind"]
        SW["Service Worker (Web Push / Offline Cache)"]
        VM["State Management (TanStack Query / Zustand)"]
    end

    subgraph APILayer["Application API & Edge Gateway"]
        AuthMid["Auth Middleware (Supabase JWT / Session)"]
        RBAC["Server-Side RBAC Enforcement"]
        AppRoutes["Core App API Routes (/api/events, /api/rooms)"]
        IngestRoutes["Consented Ingest Gateway (/api/ingest)"]
    end

    subgraph IngestionLayer["Ingestion & Connector Engine (Worker Pool)"]
        Queue["BullMQ / Redis or PgBoss Job Queue"]
        RateLimiter["Upstream Rate Limiter & Concurrency Throttler"]
        VTOPConn["VTOP Connector (Verified TLS, Cheerio)"]
        LMSConn["LMS Connector (Moodle WebService / Parser)"]
        VITOLConn["VITOL Connector (Moodle AJAX Parser)"]
    end

    subgraph CoreEngine["Core Domain Engines"]
        Normalizer["Canonical Event Normalizer"]
        DiffEngine["Change Detection & Versioning Engine"]
        NotificationOutbox["Notification Outbox & Deduplication Engine"]
    end

    subgraph PersistenceLayer["Persistence Layer (PostgreSQL)"]
        DB[(Relational DB: PostgreSQL)]
        Vault[(Encrypted Secret / Token Vault)]
    end

    subgraph DeliveryLayer["External Notification Delivery"]
        WebPush["Web Push Gateway (VAPID)"]
        Email["Transactional Email (Resend / AWS SES)"]
    end

    UI --> AuthMid
    SW --> UI
    VM --> AppRoutes
    AppRoutes --> RBAC
    RBAC --> DB
    IngestRoutes --> Queue
    Queue --> RateLimiter
    RateLimiter --> VTOPConn
    RateLimiter --> LMSConn
    RateLimiter --> VITOLConn
    VTOPConn --> Normalizer
    LMSConn --> Normalizer
    VITOLConn --> Normalizer
    Normalizer --> DiffEngine
    DiffEngine --> DB
    DiffEngine --> NotificationOutbox
    NotificationOutbox --> DB
    NotificationOutbox --> WebPush
    NotificationOutbox --> Email
```

---

## 2. Architectural Layers & Boundaries

In accordance with strict clean-architecture patterns (aligned with layered architecture principles):

### 2.1 UI Layer (Presentation)
* **PWA Web App:** Next.js App Router (React 19, Tailwind CSS, Lucide icons, Radix UI primitives).
* **View / ViewModel Separation:** Lean view components consuming reactive query hooks (`useEvents`, `useRooms`, `useSourceHealth`). No direct database access or scraping logic in frontend components.
* **Offline Resilience:** Service worker caches static application shells and stores recent calendar events in client-side IndexedDB for zero-latency offline access.

### 2.2 Application API Layer
* **Zero Client Trust:** All mutations (join room, post deadline, mute event, sync account) pass through rigorous server-side authorization. Client-supplied student IDs or room roles are completely ignored; identity is extracted exclusively from validated session claims (`auth.uid()`).
* **Strict Input Validation:** All payloads validated against Zod schemas at API boundaries.

### 2.3 Ingestion & Connector Worker Pool
* **Worker Isolation:** Scraping and upstream HTTP calls run in an isolated worker runtime, never in the synchronous request path of user UI actions.
* **Network Discipline:**
  * Strict TLS validation enabled on all outbound clients (`rejectUnauthorized: true`).
  * Exact upstream hostname allowlisting (`vtopcc.vit.ac.in`, `lmscc.vit.ac.in`, `vitolcc.vit.ac.in`). All other hosts rejected (SSRF prevention).
  * Strict timeout budgets: 8-second connect timeout, 15-second total response timeout.
  * Concurrency caps: Maximum 3 simultaneous connections per upstream target to avoid DDoS or IP blacklisting.

### 2.4 Change Detection & Versioning Engine
* **Material Hashing:** Computes deterministic SHA-256 digests over normalized material fields (`exam_date`, `exam_time`, `venue`, `seat_no`). Ignores DOM whitespace, scraping timestamps, and session tokens.
* **Audit Trail:** Any material delta appends a record to `event_versions` and `event_field_changes` with exact `(field, old_value, new_value)` tuples.

### 2.5 Notification Outbox Engine
* **Outbox Pattern:** Notifications are inserted transactionally into `notification_outbox` within the same database transaction that commits the event change.
* **Delivery Idempotency:** Outbox workers claim rows with `FOR UPDATE SKIP LOCKED` and deduplicate on a composite unique index: `hash(user_id, event_id, version_number, channel, notification_type)`.

---

## 3. Complete Entity Relationship Model (ERD)

```mermaid
erDiagram
    USERS ||--o{ SOURCE_ACCOUNTS : owns
    USERS ||--o{ USER_EVENT_PREFERENCES : configures
    USERS ||--o{ ROOM_MEMBERS : joins
    USERS ||--o{ PUSH_SUBSCRIPTIONS : registers
    USERS ||--o{ NOTIFICATION_OUTBOX : receives

    ROOMS ||--o{ ROOM_MEMBERS : contains
    ROOMS ||--o{ ROOM_INVITES : generates
    ROOMS ||--o{ CANONICAL_EVENTS : hosts

    SOURCE_ACCOUNTS ||--o{ SYNC_JOBS : triggers
    SYNC_JOBS ||--o{ SYNC_LOGS : records

    CANONICAL_EVENTS ||--o{ EVENT_VERSIONS : tracks
    EVENT_VERSIONS ||--o{ EVENT_FIELD_CHANGES : details
    CANONICAL_EVENTS ||--o{ USER_EVENT_PREFERENCES : targets
    CANONICAL_EVENTS ||--o{ NOTIFICATION_OUTBOX : generates

    USERS {
        uuid id PK
        string email UK
        string registration_number UK
        string display_name
        timestamp created_at
        timestamp updated_at
    }

    SOURCE_ACCOUNTS {
        uuid id PK
        uuid user_id FK
        string source_type "vtop | lms | vitol"
        string status "active | auth_required | rate_limited | error"
        timestamp last_successful_sync_at
        timestamp last_attempt_at
        string last_error_message
        string auth_token_reference
        timestamp created_at
    }

    SYNC_JOBS {
        uuid id PK
        uuid source_account_id FK
        string trigger_type "scheduled_midnight | manual_refresh | priority_check"
        string job_status "queued | running | completed | failed"
        int items_detected
        int items_changed
        int items_unaltered
        timestamp started_at
        timestamp completed_at
    }

    CANONICAL_EVENTS {
        uuid id PK
        string origin "vtop | lms | vitol | room"
        string source_event_id "deterministic compound key"
        uuid owner_user_id FK "null if room event"
        uuid room_id FK "null if official event"
        string kind "cat | fat | seating | da | assignment | quiz | project"
        string title
        string course_code
        string class_id
        string slot
        date starts_on
        time starts_at
        time ends_at
        time reporting_at
        timestamp due_at
        string venue
        string seat_location
        string seat_number
        string status "scheduled | moved | cancelled | completed"
        string provenance "official | student_created"
        int current_version
        string material_hash
        timestamp last_verified_at
        timestamp created_at
    }

    EVENT_VERSIONS {
        uuid id PK
        uuid event_id FK
        int version_number
        string material_hash
        jsonb full_snapshot
        string change_summary
        timestamp recorded_at
    }

    EVENT_FIELD_CHANGES {
        uuid id PK
        uuid event_version_id FK
        string field_name "exam_date | exam_time | venue | seat_no"
        string old_value
        string new_value
        timestamp created_at
    }

    USER_EVENT_PREFERENCES {
        uuid id PK
        uuid user_id FK
        uuid event_id FK
        boolean is_completed
        boolean is_muted
        boolean is_hidden
        timestamp completed_at
        timestamp updated_at
    }

    ROOMS {
        uuid id PK
        uuid owner_id FK
        string name
        string course_code
        string section
        string posting_mode "admins_only | approval_required | open"
        timestamp created_at
    }

    ROOM_MEMBERS {
        uuid id PK
        uuid room_id FK
        uuid user_id FK
        string role "owner | moderator | member"
        timestamp joined_at
    }

    ROOM_INVITES {
        uuid id PK
        uuid room_id FK
        string token_hash UK
        timestamp expires_at
        int max_uses
        int uses_count
        boolean is_revoked
        timestamp created_at
    }

    NOTIFICATION_OUTBOX {
        uuid id PK
        uuid user_id FK
        uuid event_id FK
        int event_version
        string notification_type "schedule_changed | seating_allotted | deadline_moved | reminder"
        string channel "in_app | web_push | email"
        string title
        string body
        jsonb payload
        string status "pending | sent | failed | cancelled"
        string idempotency_key UK
        timestamp scheduled_for
        timestamp sent_at
        int retry_count
        string error_message
    }

    PUSH_SUBSCRIPTIONS {
        uuid id PK
        uuid user_id FK
        string endpoint UK
        string p256dh_key
        string auth_key
        string user_agent
        timestamp created_at
    }
```

---

## 4. Stack Recommendation & Explicit Trade-Off Analysis

| Dimension | Option A: Fully Serverless (Vercel + Supabase) | Option B: Hybrid (Vercel Web + Containerized Ingest Worker) | Option C: Dedicated Self-Hosted (Fly.io / Render Docker) | Recommended Choice |
|---|---|---|---|---|
| **App Web / PWA** | Next.js on Vercel Edge/Serverless | Next.js on Vercel | Next.js in Node Docker container | **Option B** (Vercel for UI + Edge CDN) |
| **Ingestion Worker** | Serverless Functions (Max 15–60s execution) | Docker Container (Node.js on Fly.io / Render / AWS ECS) | Same container or background thread | **Option B** (Container for scrapers) |
| **Scheduler & Queue** | Vercel Cron + QStash (HTTP webhook) | BullMQ + Redis or PostgreSQL pg-boss | In-memory cron or Redis BullMQ | **Option B** (pg-boss or BullMQ on Redis) |
| **Database** | Supabase Managed PostgreSQL | Supabase Managed PostgreSQL | Self-hosted PostgreSQL on Docker | **Supabase Managed PostgreSQL** |
| **Worker Outbound IP Stability** | Dynamic shared IPs (Risk of university IP ban) | Fixed Egress IP via NAT Gateway / Proxy | Fixed VPS / Container IP | **Fixed Egress Proxy** (Essential for VIT IP whitelisting/reputation) |
| **Cost at Pilot Scale (100 users)** | \$0 – \$25 / mo | \$10 – \$30 / mo | \$15 – \$40 / mo | **Option B (~$15/mo)** |

### Architectural Rationale for Option B:
1. **Scraping Timeouts:** University portals often suffer from high latency (5–12 seconds per page load during exam periods). Serverless functions on Vercel have hard execution limits and can time out abruptly during multi-page calendar walks. A long-lived Node.js worker pool handles slow I/O gracefully without premature drops.
2. **Connection Pooling & IP Control:** VTOP aggressively monitors scraping patterns. Running headless scrapers from rotating serverless cloud IPs triggers security firewalls. A dedicated worker with a controlled proxy egress allows predictable request rates, exponential backoff, and respectful traffic shaping.
3. **PWA User Experience:** Vercel excels at fast global delivery of Next.js frontend assets, server-rendered React components, and edge routing for the student dashboard.

---

## 5. API Contracts (REST / JSON)

### 5.1 Calendar & Events Endpoint
* **`GET /api/v1/events`**
  * *Headers:* `Authorization: Bearer <jwt>`
  * *Query Params:* `from=2026-11-01&to=2026-12-01&origin=vtop,room&kind=cat,fat`
  * *Response (200 OK):*
    ```json
    {
      "events": [
        {
          "id": "e3b0c442-98fc-1c14-9afbf4c8996fb924",
          "origin": "vtop",
          "kind": "cat",
          "title": "CAT 2 - Sample Mathematics",
          "courseCode": "BMAT101",
          "classId": "DEMO-CLASS",
          "startsOn": "2026-11-27",
          "startsAt": "14:00",
          "reportingAt": "13:30",
          "venue": "DEMO-BUILDING-201",
          "seatLocation": "Row 1",
          "seatNo": "EXAMPLE-09",
          "status": "scheduled",
          "provenance": "official",
          "currentVersion": 2,
          "lastVerifiedAt": "2026-11-20T17:28:00Z",
          "userPreference": {
            "isCompleted": false,
            "isMuted": false,
            "isHidden": false
          }
        }
      ],
      "sourceHealth": {
        "vtop": { "status": "active", "lastVerifiedAt": "2026-11-20T17:28:00Z" },
        "lms": { "status": "auth_required", "lastVerifiedAt": "2026-11-18T10:15:00Z" },
        "vitol": { "status": "active", "lastVerifiedAt": "2026-11-20T17:28:00Z" }
      }
    }
    ```

### 5.2 Room Join & Invite Endpoint
* **`POST /api/v1/rooms/join`**
  * *Headers:* `Authorization: Bearer <jwt>`
  * *Request Body:* `{ "inviteToken": "inv_9f8e7d6c5b4a" }`
  * *Response (200 OK):*
    ```json
    {
      "roomId": "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      "roomName": "CSE-A 2026 Exam Group",
      "role": "member",
      "postingMode": "approval_required"
    }
    ```
  * *Response (400 Bad Request / 404 Not Found / 410 Gone):*
    ```json
    {
      "error": "INVITE_EXPIRED_OR_REVOKED",
      "message": "This invitation link has expired or has been revoked by the room owner."
    }
    ```

### 5.3 Personal Event Preference Mutation
* **`PATCH /api/v1/events/:id/preference`**
  * *Headers:* `Authorization: Bearer <jwt>`
  * *Request Body:* `{ "isMuted": true, "isCompleted": true }`
  * *Behavior:* Updates only the caller's row in `user_event_preferences`. Does NOT affect canonical event data or other students' calendars.
