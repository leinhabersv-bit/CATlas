# CATlas Microsoft Teams setup

This is an optional, delegated, read-only Microsoft Graph connector, separate from all academic sync jobs. No Microsoft password is requested or submitted. The VTOP credentials page is used only to discover the published Microsoft email. Manual university email entry is a fallback.

## Administrator setup

1. In Microsoft Entra admin center, register CATlas in the university-approved tenant as a single-tenant Web application.
2. Register both Web redirect URIs exactly:
   - https://catalystcc.vercel.app/microsoft-callback.html
   - https://catalystcc.pages.dev/microsoft-callback.html
3. Add delegated Microsoft Graph permissions: User.Read, Team.ReadBasic.All, Channel.ReadBasic.All, Files.Read.All, Calendars.ReadBasic. Request offline_access for session renewal. Files.Read.All is required for the channel filesFolder API; access is constrained to the signed-in user's authorized files and CATlas only calls channel folders.
4. Optional permissions: ChannelMessage.Read.All and EduAssignments.ReadBasic. Enable only when VIT authorizes the relevant access. Tenant consent rules may require administrative approval.
5. In Vercel production environment settings, add MICROSOFT_TENANT_ID, MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET. The secret must be stored as sensitive; never place it in source code or frontend environment variables. Set MICROSOFT_CHANNEL_MESSAGES=true and/or MICROSOFT_EDUCATION_ASSIGNMENTS=true only after approval. Existing DATABASE_URL and CATALYST_SESSION_KEY are required. Redeploy.
6. Test with an authorized student, including account mismatch, denied consent, MFA, refresh, disconnect and both origins.

## Architecture / current scope

OAuth authorization code + PKCE, single-use expiring state, fixed callback allowlist, exact email verification via Graph /me. Encrypted tokens use a dedicated per-CATlas-session database record with cascade deletion on logout or session expiration. Compare-and-swap prevents stale writes after disconnect. No Graph tokens are delivered to the browser. Graph requests target only graph.microsoft.com v1.0; no arbitrary next-link hosts. All graph calls are read-only. No private chats are requested.

Teams page lists joined teams and channels, main-folder file metadata with creator/modifier, channel posts when authorized, and the next 30 days of calendar events plus education assignments when authorized. Lists are bounded and partial/error results are labeled. No file contents are downloaded. This first release does not merge Microsoft dates into the main CATlas calendar, crawl nested folders, subscribe to push notifications, or run background synchronization. Manual fetch is intentional until university access and actual data shapes are tested.

Official docs:
- https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
- https://learn.microsoft.com/en-us/graph/api/user-list-joinedteams
- https://learn.microsoft.com/en-us/graph/api/channel-get-filesfolder
- https://learn.microsoft.com/en-us/graph/api/channel-list-messages
- https://learn.microsoft.com/en-us/graph/api/educationuser-list-assignments
