# Misión Mascota (mobile PWA)

A pet-case app that works with no server. Each phone stores cases in IndexedDB. Two phones swap the cases each one lacks by
showing QR codes to each other. Matching runs on the phone. The app can import public posts from misionmascota.org and,
when the family agrees, publish their own lost and found cases there, but it does not need the site to work.

## Commands

```sh
npm install
npm run dev       # http://localhost:5173 (camera works on localhost; on a real phone use HTTPS)
npm test          # unit tests: base45, Bloom, frames, signatures, SDP, matching, mapping
npm run check     # types
npm run build     # → dist/ (static files)
```

## Configuration

Build-time settings go in `.env.local` (see `.env.example`): the misionmascota.org API, the map tile server, the
donation link and the public source URL. The defaults are the official deployment.

## Deploy (subdomain)

1. `npm run build`
2. Upload `dist/` to the host, e.g. `app.misionmascota.org`. Any static hosting works: nginx, Cloudflare Pages, S3.
   Sample config: `deploy/nginx.conf`.
3. `index.html`, `sw.js` and `manifest.webmanifest` need `Cache-Control: no-cache`. `assets/*` are immutable.

**Updates:** deploy new files and nothing else. Open phones download the new version in the background and show a banner
saying a new version is available. Tapping it applies the update. Data is not touched.

Paths are relative (`base: './'`), so the app also works from a sub-path.

## How it works

| Piece | File | Notes |
|---|---|---|
| Data | `lib/types.ts`, `lib/db.ts` | IndexedDB (`idb`, 1 KB). Field codes follow **MEIDAM-AR 0.3.0** |
| Identity | `lib/identity.ts` | Ed25519 (WebCrypto), one key pair per phone. Only the author can change or close a case |
| Wire format | `lib/wire.ts` | Fixed-order signed tuple. Photos travel outside the signature, each checked against a signed SHA-256 digest |
| Photos | `lib/image.ts` | Two versions: thumbnail 320 px ≤24 KB (lists, QR) and HD ≤1280 px ≤200 KB (case page, direct connection only). WebP, JPEG where WebP can't be encoded |
| Extra photos | `lib/gallery.ts`, `lib/db.ts` (`blobs`) | Up to 5 more per case. Their digests go in a gallery record signed apart from the case (wire element 6, so older phones still verify the case). Bytes live in the `blobs` store keyed by digest; unused ones are deleted at start-up. Matching compares every photo pair |
| Messages | `lib/codec.ts` | CBOR + built-in `deflate-raw` |
| QR | `lib/frames.ts`, `lib/base45.ts` | Base45 (QR alphanumeric mode), 480 B frames shown in a loop; the reader collects frames in any order |
| Reading QR | `lib/qrscan.ts` | Built-in `BarcodeDetector`; on iPhone, zxing-wasm served by the app itself (works offline) |
| Direct link | `lib/rtc.ts` | WebRTC whose offer and answer travel in the QR codes (~150 B). No signaling server |
| Sync | `lib/sync.ts`, `pages/Sync.svelte` | Bloom filter of "what I have" + area of interest → only the missing cases are sent. Each filter has a random salt, so a false positive in one sync is not one in the next |
| Matching | `lib/match.ts`, `lib/match.worker.ts`, `lib/rematch.ts` | Rules + 0-100 score + photo dHash, in a Web Worker. Notifies at ≥70. Incremental: kv `mstate` keeps a fingerprint per case (version, status, expiry, photo hash, extra photos). A case that changed or was just followed is scored against everything; the rest only against the cases that changed. A full sweep runs when the threshold or the votes change, and at least every 12 h, since scores drift with time. Keeps the best 30 per case |
| Community votes | `lib/votes.ts`, `components/VoteBar.svelte` | Anyone looking at a possible match can vote "Puede ser" / "No es". Each vote is `['v',1,a,b,val,t,voter]` signed with the phone key: one per phone per pair, newest wins, 0 takes it back. Stored in the `votes` store; travel in every sync (own Bloom filter `vb` in Hello/Request, `vt` in Data and case files; older phones ignore both). Kept only when both cases are on the phone; at most 300 per voter key, expire after 120 days. Votes move a candidate's rank by at most ±15 points (shown score unchanged), so they bring borderline candidates into view but cannot override hard rules. When the owner discards a candidate, that also publishes their "No es" (restoring takes it back). A new "Puede ser" from another phone on a pair involving your case sends a notification |
| Provenance | `lib/provenance.ts`, `components/SyncSummary.svelte`, `docs/trust.md` | Each case remembers, locally, the exchange that first brought it (`via`: session, peer key, kind). In a live sync both phones prove their keys: Hello carries a random nonce `n`, B's reply signs A's (`ps`), A's first Data signs B's; old phones stay anonymous. Case files are signed by their packer (`pk`, `ps` over `[c, vt, kn, f]`). After every sync or file a summary lists who published what came in, with undo per author, undo all, and block (asks once more). Undone cases go to kv `dropped` (refused and added to the Bloom filter until they expire); sessions stay 30 days in Ajustes → Casos recibidos. Blocking a key deletes its cases, votes and knocks and refuses them from then on. Mine and followed cases are never undone |
| Site attestations | `lib/attest.ts` | The phone asks misionmascota.org (`POST /api/v1/app-trust/attestation`, signed `attest`) what it vouches for about its key: cases published after the e-mail code and how many ended reunited. The site signs it with the moderation operational key under the root certificate, prefix `mm-attest/1`, for 90 days. It travels beside the author's cases (`ta`, QR included) and shows on the person page; receipt signers with one count apart from people you know |
| Co-signed reunions | `lib/reunions.ts`, `components/ReunionAsk.svelte` | "Nos reencontramos con este caso" on a candidate of my open lost case signs `['u',1,a,b,auA,auB,t]` and closes my case. The record travels like a vote (Bloom `rb`, Data `ru`, files, backup) to phones holding either case; the other author gets "¿confirmás?" on Home and the case page, and Sí adds their signature (and offers to close their case). Only records signed by both count: case page, person page ("reencuentros confirmados por la otra parte", "Acertó en N comparaciones" for "Puede ser" votes cast before) |
| Meeting receipts | `lib/receipts.ts`, `pages/Person.svelte` | After a live sync where both keys proved themselves, each phone signs `['m',1,signer,subject,isoWeek]` for the other (in its first message after the proof: Data, or the photo round's `w` for the phone that scanned first on a direct link). I keep receipts about me (kv `receipts`, 200, 52 weeks, in the backup) and attach up to 16 as my bundle (`tb`) beside my cases, only on a direct link and in case files, never in QR; carriers keep each author's fresher bundle while they hold that author's cases (kv `bundles`). A receipt counts only when its signer is a contact I met in person or trust: the person page shows "La conocen en persona N personas que vos conocés" with their names. Strangers vouching for each other add nothing |
| Moderation | `lib/moderation.ts`, `components/ReportCase.svelte`, `scripts/moderation-root.mjs` | "Denunciar" on a received case sends its text, author, version, public contact and thumbnails, signed (`report`), only to `POST /api/v1/app-moderation/reports`; the case leaves this phone at once (optionally with a block). Staff may remove a case, a photo (any copy, by digest) or a key. A removal (tombstone) is text-signed (`mm-moderation/1`) by the site's operational key under a certificate from the root key in `VITE_MODERATION_ROOT` (empty: nothing is obeyed). Phones pull them (`GET …/tombstones?since=`, at most every 6 h) and pass them on in every sync (Bloom `xb` in Hello/Request, `xt` in Data and case files), delete what they name (my own cases stay but stop travelling) and refuse it. Never lifted; 365 days. See docs/trust.md for the keys |
| Contacts | `lib/contacts.ts`, `pages/Person.svelte`, `pages/Contacts.svelte`, `components/PersonChip.svelte`, `components/NameAsk.svelte` | Local only, never travels (kv `contacts`, in the backup). Per key: my name for it, trust (Confío / Sin opinión / Bloqueada; a name never implies trust, and Bloqueada is the block list), a private note, and how sure I am who it is: *nombrado*, *visto en persona* (proved its key in a live sync, set automatically) or *verificado* (we compared the 16-digit verification code from SHA-256 of the key). Wherever a key shows, my name replaces it, else "Persona" plus the first 8 digits of the code (the old 6-character key prefix was cheap to imitate); ✓ marks trusted keys. Each key has a page (`#/persona/<pk>`): name, trust, code, facts from this phone (cases it published, first seen, what it carried and I undid), its cases, undo what it brought. After a live sync the app asks "¿Con quién compartiste?". Ajustes → Contactos lists them and shows my own code. 1000 at most. Replaces the reputation ranking, whose points could be faked |
| Contact channels | `lib/contact.ts`, `components/ChannelList.svelte` | Kept once per phone (Ajustes → Cómo contactarte), in two lists. **Public** (Instagram, misionmascota.org user, email, phone with a warning, other): each case ticks which to show, written as readable text in the signed `contact` slot (`IG @luna · MMN luna22`), so older phones and case files show it as-is. **Private**: never leave the phone (only the backup file), revealed one person at a time in a knock reply |
| Knocks | `lib/knocks.ts`, `lib/box.ts`, `components/Knocks.svelte` | How a finder reaches an owner without a published contact. Each phone has an X25519 key (WebCrypto, `@noble/curves` loaded on demand where it is missing); its public half travels with my cases in a box record `['x',1,au,pub]` signed apart from the case (wire element 7, gallery place null if none). A knock is `['k',1,case,re,t,au,box]` signed with the sender's phone key; `box` is a sealed box (ephemeral X25519 + HKDF-SHA256 + AES-GCM) holding the sender's contact, a note, their box key and optionally their related case. `re` null goes to the case author; a reply sets `re` to the finder's key, is sealed to the finder's box key, and is only accepted from the case author. Travels in every sync like votes (Bloom `kb` in Hello/Request, `kn` in Data and case files; older phones ignore both), kept only by phones holding the open case. Caps: 20 live per sender (author replies exempt), 5 per sender, case and recipient, box ≤ 1200 B, 60 days, dropped when the case closes. Owners can block a sender key |
| Knock relay | `lib/relay.ts`, `pages/Settings.svelte` | Optional, off by default (Ajustes → Compartir → "Avisos también por misionmascota.org"), and only while the site's `GET /api/v1/app-cases/config` says `relay: true`. When on and online, the phone hands its own knocks and replies to `POST /api/v1/app-relay/knocks` (the signed tuple's CBOR bytes and signature, base64url, as-is) and fetches, with `POST …/knocks/pull` signed by its key, replies to that key and knocks on its open cases, from a cursor. Runs at start, on reconnecting, on coming back to the foreground, every 5 minutes while open (at most once a minute in all) and right after sending a knock. What arrives goes through `applyKnocks` like a knock from a peer, so the site cannot forge or alter one; it sees what any carrying phone sees (case, sender key, time, recipient key of a reply), never the box. Knocks keep travelling phone to phone either way. Site side: `App\Services\MobileApp\KnockRelay` |
| Usage statistics | `lib/stats.ts`, `components/StatsNotice.svelte`, `docs/stats.md` | On by default (Ajustes → Funciones con internet → "Estadísticas de uso"). One report per local day to `POST /api/v1/app-stats/reports`, only while the site's config says `stats: true` and after the one-time notice (intro or Home card) was shown. Carries a random stats ID (kv `stats:id`, never the phone key, not in backups), app version and platform, syncs by transport, cases held/received/sent, votes and knocks as counts, a province and geohash-4 cell from the zone or the cases held (never GPS), and the cases that arrived that day (weekly: every active case held) as `SHA-256(salt ‖ id)[0..8]` with the site's yearly salt. Offline days queue (≤30). Off sends nothing and forgets the ID, counters and queue. "Ver qué se envía" shows the queue and the last report sent |
| misionmascota.org | `lib/mm.ts` | `GET /api/v1/pets` (import), `GET /api/v1/pets/match` (online search). Public, CORS open |
| Publish on the site | `lib/publish.ts`, `lib/linked.ts`, `components/PublishToSite.svelte` | Optional, for my lost and found cases. `POST /api/v1/app-cases` with the case (MEIDAM-AR codes), its photos, an e-mail and optionally a phone and privacy level, all signed with the phone key. The site mails a code; nothing is public until it is typed back (or the e-mail's link is opened). Then the case gets the post's address in its signed `url`, and every phone drops the imported copy of that post (`mm:<id>`). Closing the case here (reunido/desisto) closes the post, signed by the same key; offline it waits for a connection. If the site closed it first, the case page asks before closing it here. The token lives in kv `pub:<caseId>` |
| Sightings to the site | `lib/sightings.ts`, `pages/Settings.svelte` | On by default (Ajustes → Funciones con internet → "Avistajes a misionmascota.org"), and only while the site's config says `sightings: true`. My open seen cases with a photo, a place (map point or locality) and a date in the last 30 days go to `POST /api/v1/app-sightings`: the case (MEIDAM-AR codes plus collar colour, never the contact) and up to 5 photos, signed with the phone key (`sighting`: case SHA-256, photo SHA-256s). The site keeps it as a quick sighting for its team to review and compare with its lost posts, once per key and case. Sent once, right after saving and at start or on reconnecting for those still waiting; a refusal is kept in kv `sight:<caseId>` and tried again only for a new version. The case page has a button to send it by hand (not sent yet or refused): one try a minute per case (kv `sightTry:<caseId>`), never one the site already took, never alongside a running flush, and it lists every reason the site or the phone gives when it cannot. Site side: `App\Services\MobileApp\AppSightings` |
| Weekly heartbeat | `lib/heartbeat.ts`, `components/HeartbeatAsk.svelte`, `src/sw.js` (`periodicsync`) | Once a week the app asks about each of my open lost and found cases: "¿Seguís buscando?" / "¿Seguís cuidando?". Yes is a heartbeat: the case is re-signed with a new `v` and `t`, and `exp` moves to at least 30 days ahead, so it travels with every share (QR, direct link, case file, request link) to phones on any version, with no wire change. Others see when the author last gave a sign of life (`t`); a case nobody confirms stops travelling when `exp` passes. "Apareció" / "Dejé de buscar" close it as usual. Asked by notification (buttons answer it, `#/caso/<id>?latido=sigo`) from the service worker when the browser grants Periodic Background Sync (installed app, Chrome on Android), else when the app opens or comes back to the foreground; a card on Home and on the case page either way. On misionmascota.org a heartbeat is a velita (`POST /api/v1/app-cases/{token}/heartbeat`, signed; offline it waits); a velita, renewal or check-in answer on the site (`heartbeat_at` in its status, read at most daily) counts as a heartbeat here |
| Roles | `lib/roles.ts`, `pages/Home.svelte`, `docs/roles.md` | Family (my open lost case), keeper (my open found case) and volunteer (Ajustes or the intro's "¿Qué te trae?"). Family and keeper come from my cases and are never stored; volunteer is the only switch. Local only, they never travel. With an open lost or found case, Home's list starts at that case's scope: the opposite kinds (lost → found and seen, found → lost), the same species, within 50 km of its map point (otherwise its province), and its date with 3 days of slack. Each part is a removable tag. A "Buscando para" chip row picks which of my cases the list serves (`seekFor`), or "Todos" / "Ayudar" |
| Volunteer tools | `lib/needs.ts`, `lib/track.ts`, `lib/digest.ts`, `lib/follow.ts`, `pages/Tracked.svelte` | Volunteer mode only. With no case of theirs selected, Home starts with "Necesitan ayuda": others' open lost and found cases in the zone (Ajustes → Mi zona), ranked by followed cases with unvoted comparisons, cases posted in the last 2 days, followed cases with no comparison, and phone cases with no sign of life in 21 days. Cases marked revisado or "cerrado para mí" are left out. A status (por revisar / contactado / en seguimiento / cerrado para mí) and a private note per case, in kv `track`, apart from the cases like `checked`: in the backup, pruned with the case, never shared. Choosing a status follows the case. "Seguir todos (N)" follows a filtered list. A phone follows at most 200 cases (`MAX_WATCH`, own cases not counted). Followed cases live on `#/seguidos`, grouped by status. Comparisons on followed cases notify at once only at score ≥ 90 or on another phone's "Puede ser"; the rest add to kv `digest` and go out as one summary, the first time the app runs after 9:00 |
| Fostering | `lib/foster.ts`, `wire.ts` (`fosterTuple`), `components/AdoptAsk.svelte` | Found cases only. The keeper can set "Puedo tenerlo hasta" (a date) and "Busca hogar" in the case form. Both travel in a foster record `['o',1,id,v,au,[keep,adopt]]`, signed apart from the case and tied to its version (wire element 10; older phones ignore it). Not sent to misionmascota.org yet. Cards show "Tránsito por vencer" within 7 days and "Busca hogar"; both feed the volunteer queue and digest. A month after a found case with no family, a card asks the keeper "¿Busca hogar?" ("Todavía no" waits 30 days) |
| Links to other platforms | `lib/links.ts`, `wire.ts` (`linksTuple`), `components/LinkEditor.svelte`, `components/LinkChips.svelte`, `pages/ShareLink.svelte` | "También publicado en": up to 5 links per case to posts about it on Facebook, Instagram, TikTok, X, YouTube, Threads, a WhatsApp channel or any other https site. Only the author sets them, in the case form or right on the case page; travel in a links record `['l',1,id,v,au,[links]]`, signed apart from the case and tied to its version (wire element 11; older phones ignore it). Every link is kept clean (https, main host, trackers like `fbclid`/`igsh`/`utm_*` dropped, ≤200 chars) and a received list is checked by cleaning it again. Add one by pasting, with "Pegar", from a link on the clipboard (offered on its own where the browser allows reading it without asking), or by sharing it from another app to the installed app (manifest `share_target` `text`/`url` → `#/link`, which picks one of my open cases or starts a new one). Known platforms open at once; any other site first shows its full address. Same link on two cases of the same kind → "¿Duplicado?" on both. Facebook and TikTok share links are redirects the phone can't follow, so they only match the exact same share link. Not sent to misionmascota.org yet |
| Links to the site | `lib/sitelink.ts` | Every link to misionmascota.org carries `from=app&return=<current screen>`, so the site shows "Volver a la app" back to that screen |
| Export | `lib/meidam.ts` | MEIDAM-AR JSON document per case |
| Case file | `lib/bundle.ts`, `src/sw.js` | One or more cases with all their photos in a self-contained `.html` file (Android's share sheet refuses unknown file types, and anyone who opens it without the app still sees the case). The signed data sits inside it and is checked on import like any case from a peer. Sent by WhatsApp, Nearby Share, AirDrop or email; opened from Compartir → Abrir archivo, or shared straight to the installed app (manifest `share_target`, caught by the service worker) |
| Share to follow | `lib/follow.ts`, `pages/CaseView.svelte` | Sharing a case (QR or case file) can ask the receiver to follow it: "Que quien lo reciba lo siga" adds the case id to `f` in the Data message or case file (older phones ignore it). The receiving phone follows it at once (matches, notices, HD photos, kept past expiry), unless it is its own. Unsigned on purpose: following is a local flag the receiver can undo. Only ids of cases in the same payload, at most 5. The follower cannot edit, close or read knocks |
| Request link | `lib/sync.ts` (`request`, `readRequest`), `pages/Sync.svelte` | For phones that are apart: the Bloom filter and area go in a link (`#/sync?pedido=…`, a few KB, never sent to a server). Whoever opens it gets a case file with only the cases the requester lacks, newest first, up to ~24 MB; a second request brings the rest |
| Map | `lib/map.ts`, `components/MapBox.svelte`, `pages/MapPage.svelte` | Leaflet + OpenStreetMap tiles, loaded only when a map is open. Others' cases are drawn at their ~1 km cell (`geo.ts` `blur`), never the stored ~100 m point. The service worker keeps tiles already seen (cap 2000) so a map viewed before still draws offline; nothing is fetched ahead (OSM tile policy) |
| Service worker | `src/sw.js` + plugin in `vite.config.ts` | Small, no Workbox. Also wakes for the weekly heartbeat question. Precache list is generated at build |

### Sync flow

```
A shows QR 1: hello {Bloom, area, WebRTC offer}            → B scans it
B shows QR 2: reply {Bloom, area, WebRTC answer}           → A scans it
  ├─ direct connection opens (same Wi-Fi / hotspot / STUN) → both send their deltas with thumbnails and HD photos, in seconds
  │    then, if both understand it (Hello flag g): each sends a want list of gallery photo digests it lacks,
  │    and gets back only bytes whose digest it asked for (thumbnails for all cases; HD for own, followed and matches)
  └─ no connection (8–14 s)                                → A shows animated QR 3 (cases for B) → B scans it
                                                             B shows animated QR 4 (cases for A) → A scans it
```

A single case can also be shared from its page (one animated QR). The other phone reads it with "Escanear".

### Safety rules

- Signature checked on every received case. A changed field means it is dropped.
- At most 20 open cases accepted per author key. At most 8 hops. Cases expire (90 days for your own, 120 for imported ones); each weekly heartbeat keeps your own going for at least 30 more days.
- Imported misionmascota.org posts carry no signature. They are only accepted if the id and the URL agree
  (`https://misionmascota.org/mascota/ficha/<id>`). Their photo never travels between phones: each phone shows the site's
  own image.
- Location is rounded to 3 decimals (~100 m). Contact is opt-in, and the form warns that it cannot be taken back.
- STUN (public, optional, can be turned off in Ajustes) only discovers addresses. Cases never pass through any server,
  except one the family publishes on misionmascota.org (the box on new lost and found cases starts ticked; nothing
  goes public until the e-mailed code is typed back).

## Known limits

- `misionmascota.org/storage` sends no CORS header, so the app cannot keep offline copies of imported photos or compare
  them by photo. One header fixes it: see the end of `deploy/nginx.conf`.
- WebRTC between two phones on mobile data (CGNAT) usually fails without TURN. In that case the app falls back to QR on
  its own, and extra photos can go as a case file instead.
- Sharing a file straight to the app works only on Android with the app installed. On iPhone, save the file and open it
  from Compartir → Abrir archivo.
- iOS clears data of sites that are not installed after 7 days without use. Install the app on the home screen and
  use the backup in Ajustes.

## Forks

You are welcome to fork and deploy your own version. Before you do:

- Rebrand it: the license covers the code, not the Misión Mascota name or logos. See `TRADEMARKS.md`.
- Use your own map tile server or provider (`VITE_TILE_URL`). The OSM tile policy does not allow heavy use of
  `tile.openstreetmap.org`.
- Point `VITE_SOURCE_URL` at your public source code (required by AGPL-3.0 §13 for a modified version).
- Update the host names and the CSP in `deploy/nginx.conf`, and the environment URL in `.gitlab-ci.yml`.

## Contributing and security

See `CONTRIBUTING.md`. Report security problems privately, as described in `SECURITY.md`.

## License

Copyright © Misión Mascota contributors.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General
Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any
later version. It is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied
warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See `LICENSE` for the full text.

The "Misión Mascota" name and logos are not covered by this license: see `TRADEMARKS.md`.
