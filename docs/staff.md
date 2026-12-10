# Staff link: moderating misionmascota.org sightings from the app

Decided 2026-12-10. Site staff and volunteers link a phone to their misionmascota.org account and review app sightings
from the app: approve (they surface on the public wall) or disapprove (they never do). This is the first server-backed
feature behind a site login, and the base that phase 6 (vetted members, docs/trust.md) builds on.

## Rules

- **Staff only.** Linking unlocks moderation for accounts that hold a staff/volunteer role on the site. Post owners
  get nothing new from it for now.
- **A separate staff key, never exported.** Linking makes a second Ed25519 key pair with `extractable: false`, kept
  in IndexedDB beside the phone key. It never goes in backups (`backup.ts`) or case files, and is never sent to
  peers. Reason: the phone key is extractable and goes out in every backup, so a linked phone key would turn any
  backup file into staff credentials. A new phone, a restored backup or cleared storage means linking again.
- **The phone key stays unlinked.** The site never learns which phone key belongs to a staff account, so it cannot
  tie a staff email to cases, receipts or the sync graph (carry receipts already show the site who synced with
  whom). Linking the phone key waits for phase 6, which needs it for the `member` tier of the attestation.
- **Signed requests, no tokens.** Every staff request is signed with the staff key, like attest/close today:
  `signedMessage(action, staffPk, t, fields)`. The site looks up `staffPk` → user, checks the user's **current**
  role on every request, refuses a `t` outside ±5 minutes and refuses a signature it has already seen. No bearer
  token or cookie lives in the app.
- **No expiry; removal works at once.** A link lasts until it is unlinked. Taking away the role stops every linked
  device right away, because the role is checked on each request. The site's account page lists linked devices
  with "Desvincular". The app can unlink itself too (signed `staff-unlink`), and forgets the staff key after.
- **Several devices, named.** Up to 5 staff keys per account, each labelled with the device name typed when
  linking. Every moderation action is logged on the site with user, key and time.
- **Online only.** Moderation buttons are disabled offline. Nothing is queued: the queue is the site's live state
  and another moderator may have settled the sighting already. The site answers 409 for a settled sighting, and the
  app shows who settled it and how.
- **Site only, never phones.** Disapproving a sighting keeps it off the site's wall. It does not issue a tombstone
  and does not touch copies on phones. Removing content from phones stays a separate, explicit tombstone action
  (docs/trust.md, moderation), because tombstones can never be lifted.

## Scrutiny window (site)

Sightings from the app (`AppSightings`) no longer reach logged-in users as soon as they arrive. Each one waits in
an internal review state until a moderator acts, or until the window ends (48 hours at deploy), when it is approved
by itself so a weekend backlog doesn't hide fresh sightings from families:

- `pending` → **approve** → `approved`: visible to logged-in users (`Auth`), as every app sighting was before.
- `pending` → **disapprove** (reason from `REASONS`, optional note) → `rejected`: never surfaces. Kept for the log
  and so the phone that sent it gets the refusal (`SentSighting.refused`) and does not send the same version again.

Reuse what the site already has for sighting review, with new wiring: the admin panel and the app call the same
service, so approving from either place does the same thing.

## Linking (typed code)

Works on any platform. A home-screen PWA on iOS does not share storage with Safari, so a redirect back from the site
would land where the staff key does not exist.

1. App: Ajustes → servidor → "Vincular cuenta de equipo". The app explains what this unlocks, and that nothing about
   the phone key or the cases goes with it.
2. Person logs in on misionmascota.org in any browser → Mi cuenta → "Vincular app". The site shows an 8-character
   code (no lookalike characters), valid for 10 minutes and usable once, tied to the logged-in user. Only accounts
   with the role see the page.
3. Person types the code and a device name into the app. The app creates the staff key (non-extractable) and sends
   `POST /api/v1/app-staff/link {code, staffPk, name, t, sig}`, signed `staff-link` over `[code, name]`.
4. The site checks code, expiry, role and signature, stores `(user_id, staff_pk, name, created_at, last_used_at)`,
   and answers with the user's display name and role. The app saves them and shows "Vinculado como …".

Someone else's link cannot hijack it: the code comes only from the logged-in session and goes into the phone by hand.

## App

- `lib/staff.ts`: makes and keeps the staff key (kv `staff`: `{pk, priv, name, role, user}`), `staffSign()`, link,
  unlink, and the queue and action calls. `signedMessage` gets the actions `staff-link`, `staff-unlink`,
  `staff-queue`, `staff-act`.
- Shown only when the site config (`app-cases/config`) has `staff: true` and this phone is linked.
- **Revisión** screen: pending sightings, newest first, with photo, place on the map, date and the MEIDAM-AR traits;
  **Aprobar** / **Rechazar** (reason). Paged. On 401/403 (role taken away or unlinked on the site) the app forgets
  the link and says why.

## Site (misionmascota)

- Table `app_staff_keys`: `user_id`, `staff_pk` (unique), `name`, `created_at`, `last_used_at`, `revoked_at`.
- Table for link codes (or cache): `user_id`, code hash, `expires_at`, `used_at`.
- Moderation log: `user_id`, `staff_pk` (null from the admin panel), sighting id, action, reason, time.
- Endpoints, all signed with the staff key except the code page:
  - `GET /cuenta/vincular-app`: web, logged in, role required: shows a code.
  - `POST /api/v1/app-staff/link`, `POST /api/v1/app-staff/unlink`.
  - `POST /api/v1/app-staff/sightings/queue` (signed, so `POST`): pending sightings, paged.
  - `POST /api/v1/app-staff/sightings/review {id, verdict, reason}`: 409 if already settled.
- Account page: linked devices with name, last used and "Desvincular".
- Signed-request middleware: staff key lookup, current role check, `t` window, replay cache of signatures for the
  window.

## Phases

- **A, site scrutiny window: built** (site branch `feat/app-sighting-review`, not merged). Sightings from the app
  go to `pending`, and the admin panel can approve/reject them. Nothing changes in the app. Details:
  - `quick_sightseeings.review_status` (`pending|approved|rejected`, null for web-form sightings, which keep their
    live flow), `reviewed_at`, `reviewed_by` (null = approved by the window's end), `review_reason`
    (`AppReportReason` codes).
  - Pending = visibility `Admin`. Approve → `Auth`, as app sightings were before. Reject → stays `Admin`.
  - `App\Services\MobileApp\AppSightingReview` is the one place that settles a sighting (admin panel now, the sweep,
    phase C's endpoints later). It only changes a row still `pending`, so two moderators can't both settle one.
  - **Auto-approve**: `app:approve-stale-app-sightings` runs hourly and approves pending sightings older than
    `MobileAppSettings::sightingReviewHours` (48 at deploy; 0 = never). Switch `reviewSightings` (on at deploy).
  - Admin: "Revisión del avistaje de la app" panel on the sighting page (Aprobar / Rechazar with a reason), filter
    "De la app, por revisar" in the list, pending count in App móvil. Setting the visibility of a pending sighting
    to anything but staff-only counts as approving it. A pending or rejected sighting can't be processed into a
    `SeenPet`.
  - `GET` status for the app gains `review` (null / pending / approved / rejected); the app ignores it for now.
- **B, linking: built** (site branch `feat/app-staff-link`, app branch `feat/staff-link`). Behind the site switch
  `MobileAppSettings::staffLink` (off at deploy), sent to the app as `staff` in `app-cases/config`. Details:
  - Staff = permission `manage posts` (the one the sighting review asks for), checked on every request.
  - Site: `app_staff_link_codes` (SHA-256 of the code, 10 minutes, one use; a new code voids older unused ones) and
    `app_staff_keys` (`staff_key`, `name`, `last_used_at`, `revoked_at`). `App\Services\MobileApp\AppStaff` holds
    every rule: `issueCode`, `link`, `authenticate` (signature within AppCaseSignature's 10-minute window, each
    signature used once, active key, current permission: 422/401/403), `unlink`.
  - Page `/mi-cuenta/telefonos-del-equipo` (staff only, 404 while the switch is off): "Pedir un código", linked
    phones with "Desvincular". Linked from App móvil in the admin panel.
  - API, signed with the staff key under the app's usual prefix (`mm-app-case/1`): `POST /app-staff/link`
    (`staff-link` over code and name, 201 with `{name, user, linked_at}`), `/me` (`staff-me`), `/unlink`
    (`staff-unlink`; also works for an account that lost staff). Throttle 10/min per IP.
  - App: `lib/staff.ts` (kv `staff`, never in backups), Ajustes → "Equipo de misionmascota.org", shown while the
    site takes links or once linked. Checks the link at start when online; forgets it on 401/403 and says why.
    Unlinking offline forgets the key here and asks to remove it on the site too.
- **C, Revisión: built** (site branch `feat/app-staff-review`, app branch `feat/staff-review`). Works once
  `staffLink` is on. Details:
  - `POST /app-staff/sightings/queue {page}` signed `staff-queue` over the page: pending app sightings, **oldest
    first** (the next to be approved by themselves), 20 a page, `{items, page, more, total}`. Each item is the case in
    the app's own codes (`sp`, `sex`, `size`, `coat`, `pat`, `colors`, `breed`, `collar`, `desc`, `date`, place),
    photo URLs, `received_at`, `auto_at` and the admin page URL (`App\Services\MobileApp\AppStaffQueue`).
  - `POST /app-staff/sightings/review {id, verdict, reason}` signed `staff-act` over id, verdict and reason ("" when
    approving): settles it through `AppSightingReview`, as the admin panel does. 409 with `{status, by, at}` when
    someone (or the window) got there first. One endpoint instead of approve/reject paths.
  - Staff throttle: link 10/min, everything else 60/min per IP.
  - App: page `#/revision` (`pages/Review.svelte`), from Ajustes → Equipo → "Revisar avistajes de la app". Photos,
    traits, colors, place, description, when it arrived and when it will be approved by itself; Aprobar / Rechazar
    with a reason (`moderation.ts` REASONS, the same codes). Online only; a 409 drops the card and says who.
- **Phase 6 (trust.md)** reuses the link flow and the account page for "Soy de la red", adding the phone key and the
  interview.

## Open

- Whether the sender's phone learns of an approval (today it learns only of refusals).
- Which site roles count as staff, and whether volunteers see the whole queue or only their province.
