# 05 — Collaborative Rooms and Personal Controls

**Status:** Proposed role model to validate in UX and threat modeling.

## Roles and permissions

| Action | Owner | Moderator | Member |
|---|---:|---:|---:|
| Create / rename room, configure permissions | Yes | No* | No |
| Invite / revoke links | Yes | Configurable | No |
| Add a room event | Yes | Yes | Depends on posting mode |
| Submit an event suggestion | Yes | Yes | Yes |
| Approve suggestion | Yes | Yes | No |
| Pin/unpin official class-created note | Yes | Yes | No |
| Edit/cancel someone else's room event | Yes | Yes (scope TBD) | No |
| Hide / mark completed / mute *own* event | Yes | Yes | Yes |
| Change another student's personal settings | No | No | No |

*Owner can delegate a subset; explicitly document any additional grants before code.

## Room posting modes
1. **Admins only:** owner/moderator can publish.
2. **Approval required:** members suggest; authorized moderators approve to publish.
3. **Open publishing:** room members publish; audit/abuse controls still operate.

## Invitations
Opaque cryptographically random tokens, optionally single-use/limited-uses/expiry. Server checks room membership and token scope; QR encodes the HTTPS join URL. Revocation and join approvals supported. Never embed university login IDs or passwords in invite URLs.

## Event states
`draft -> pending_approval -> published -> changed | cancelled` (exact allowed transitions to be finalized); auditing mandatory for edit/cancel.

## Personal actions vs shared changes
- Student `mute`, `hide`, `mark_complete`: update only their user-event preference. Do not delete official event, remove source event or alter roommates' calendar.
- Room cancellation: only permitted owner/moderator changes room event state. Record who/when/why; stop future reminders and send one change notice unless opted out.
- Student 'leave room': disable room-linked notifications; membership change is distinct from event deletion.

## Important trust rule
A class member's entry cannot impersonate an official VTOP/LMS/VITOL event. Explicit 'Class-created' label persists in calendar, details and notifications.
