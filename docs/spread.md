# Spread: phone-to-phone sharing lights velitas on misionmascota.org

Decided 2026-12-09. A case that moves from phone to phone gets seen more on the site's wall, so the network has a
visible effect on the centralized wall and families (and strangers) have a reason to pass cases on.

## Rules

- **Unit of spread: a new carrier key.** A phone that receives a case in a proven live sync (both sides signed the
  handshake, provenance.ts) and did not hold it before. QR, case files and anonymous arrivals never count.
- **Only site-linked cases.** Cases with a site post: app cases published on misionmascota.org (`url` set) and site
  posts imported into the app (`src: 'mm'`). The site post id comes from `url` (`/mascota/ficha/{id}`).
- **Carry receipt, co-signed.** Giver and receiver both sign
  `['c', 1, caseId, petId, giverPk, receiverPk, week]` (ISO week, receipts.ts `isoWeek`) during the sync, one per
  site-linked case that is a first arrival for the receiver. Neither side can forge the edge alone.
- **Counted once per case, lifetime.** A key counts toward a case the first time only. A case sitting on the same
  phones stops earning; only new spread moves it.
- **Sybil filter.** A receiver counts only if it holds a meeting receipt (phase 4) signed by a key other than the giver
  and the case author, or is site-attested. Raises cost of a farm from 2 devices to 3; payoff is capped anyway.
- **Payoff capped.** Network velitas have their own bump window, separate from the family's velita: one wall bump when
  N new qualifying carriers arrived since the last network bump, at most once per window.
- **Bump only.** Network velitas never renew an expired post and never answer check-ins: those mean "the family is
  still searching", which a stranger cannot know. Only active posts. Closed, moderated (tombstoned author/case) posts
  ignore them.
- **Accepted trade-off:** the site learns co-signed edges (giver, receiver, case, week). User chose this over a
  receiver-only receipt to make edges unforgeable and allow depth. Never published; used for counting and abuse
  review only.

## Delivery (both paths)

1. **Back to author.** Receipts gossip toward the case's holders like knocks (knocks.ts), capped per case. The
   author's phone uploads the ones for its own published cases with its heartbeat (heartbeat.ts / publish.ts).
2. **Carrier upload.** Any phone uploads the receipts it holds (its own as receiver first) when online. Own toggle in
   the server features panel, **on by default**, with a plain explanation of what is sent. Needed for site imports,
   which have no phone author.

The site dedupes by (petId, receiverPk); either path, first one wins.

## Site (misionmascota)

- `post_velitas` gains a kind (`family` | `network`) and `carrier_pk` (nullable, user_id null for network).
  One network velita per qualifying carrier, burning `networkBurnHours`.
- Endpoint takes batches of carry receipts (+ receiver's meeting receipts / attestation for the filter), verifies
  both signatures, maps petId to an active LostPet/FoundPet, stores the edge, lights the network velita.
- `Velitas::bumpForNetwork($post)`: bumps when ≥ `networkThreshold` network velitas lit since `network_bumped_at`
  and that is older than `networkBumpHours`.
- `VelitaSettings` additions (staff-tunable): `networkEnabled` (false at deploy), `networkThreshold` = 5,
  `networkBumpHours` = 24, `networkBurnHours` = 168.
- Post page and wall tile show network velitas apart from family ones: "llevado por N teléfonos esta semana".

## What people see

- **Carrier, in the app:** local tally, "ayudaste a mover 12 casos, 3 subieron en el muro". No server identity.
- **Public post:** count of phones carrying it (no names, no keys).
- **Family:** "tu caso llegó a 37 teléfonos" in the app and the site dashboard.
  Since 2026-12-11 the headline is the stats reach ("guardado en unos N teléfonos", docs/stats.md, display only)
  and the carry count is the second line ("N lo recibieron en persona").
- **Reunion credit:** carriers holding a case get told when it reunites (the close already travels to them).

## Phases

- **A, app only:** co-signed carry receipts in sync, storage, gossip toward author, local tallies (carrier and
  family). No site. Done in `src/lib/carries.ts`:
  - The giver signs first, beside each batch of cases (`Data.co = [week, [caseId, sig][]]`), naming the peer's key
    from its hello; only to peers whose hello has `cb` (they understand carries). No proof needed before signing:
    without the receiver's half the record is worthless.
  - The receiver adds its signature only for cases in that message's `fresh` (first arrival on this phone) and only
    if the giver's key proved itself in this sync (`rec.k === 'peer'`). QR live exchanges count too (capped at
    `QR_OFFERS`); single-QR receive, files and request links never make new ones.
  - Complete records (`Data.cr`) gossip like reunions to phones holding the case (bloom `cb` in Hello/Request), ride in
    case files and backups, and go straight back to the giver in the direct link's `Want.cr`.
  - Kept per case and receiver, first one wins; caps `MAX_PER_CASE` 100, `MAX_CARRIES` 3000, records naming me or
    about my cases kept first. kv key `carryReceipts` (not `carriers`, which is provenance hygiene).
  - Tallies: family on the case page ("llegó en persona a N teléfonos"), carrier on its own person page.
- **B, site:** endpoint, network velita kind, bump rule, settings, behind `networkEnabled = false`. App upload paths
  (author + carrier toggle). Done:
  - Site: `POST /api/v1/app-spread/carries` takes `{carries: [{t, g, r}], meetings: [{t, s}]}` (≤200 each), no request
    signature: every record carries its own. Answers `{done: [receiver sig], rejected, lit}`.
    App\Services\MobileApp\CarryReceipts.
  - Network velitas are not `post_velitas` rows (those mean "the family", and dark-case mail, Instagram readiness and
    admin stats read them): a counted `app_carry_receipts` row is the network velita (`lit_at`/`burns_out_at`);
    `post_network_bumps` holds the last network bump per post. Rules in `Velitas::lightForNetwork`.
  - Sybil filter resolved: any upload may carry meeting receipts about anyone (self-signed); the site keeps them
    (`app_meeting_receipts`, newest week per signer and subject). A receipt whose receiver does not qualify yet waits
    and lights when a later meeting receipt qualifies it, if it is at most `LIGHT_WEEKS` (2) old.
  - A phone case must be the post it names (its `AppCaseSubmission`), an imported one `mm:{pet}` its own pet.
  - Two switches: `MobileAppSettings::acceptCarries` (collect; config `carries`) and `VelitaSettings::networkEnabled`
    (light), both off at deploy, in the admin pages for the app and for velitas.
  - App: `src/lib/spread.ts`, hourly while online. Setting "Constancias de la red" (`spread`, on): off sends only
    receipts about my own cases (author path). Sends the meeting receipts about me and the kept bundles of receivers.
- **C, UI and switch-on:** wall tile and post page display, family dashboard, reunion credit; staff turn it on. Done:
  - Site: the velitas card on the post page shows network velitas in a box of their own (📱, not flames: flames mean
    "the family is still searching"): strangers see the burning ones, the family also the total and a nudge to keep
    passing it on, a reunited post the total. Wall tile: a 📱 N chip beside the family's flames, from the same batch
    query (`Velitas::networkLitCounts`). Family dashboard: "Llegó en persona a N teléfonos". All hidden while
    `networkEnabled` is off.
  - App: a carrier is told once when a case it passed on ends reunited (notification, else toast;
    `creditReunions`), and its person page counts how many went home.
  - "N subieron en el muro": the phone asks `POST /api/v1/app-spread/status {pets: [post ids]}` about the posts it
    passed on (≤100, newest first) after each upload, and the site answers what their pages already show (network
    velitas burning, last network bump). No key travels. Kept in kv `spread:wall`; the person page counts posts the
    network ever moved up.

## Open


- Gossip caps for receipts travelling back to the author (per case, per sync).
- Depth ("llegó a 4 saltos") from edges: shown or kept for abuse review only.
- Abuse review view for staff: chains of fresh keys feeding one post.
