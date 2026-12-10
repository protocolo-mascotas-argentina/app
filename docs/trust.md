# Trust: who sent me this, and can I trust them?

A receiver who gets invalid cases, or worse, inappropriate content, needs to see how trustworthy the source is, undo
the import, and block or report it. This replaces the reputation ranking (`lib/reputation.ts`, `pages/Ranking.svelte`),
whose points anyone can fake.

## Why the ranking goes

Every input of `pointsOf` is controlled by the author or by whoever passes the case along:

- **`shared`**: `hops` travels outside the signature. A sender who sets `hops = 1` gets "difundido" for free.
- **`days`**: the ULID time is chosen by the author and signed by the same author. A backdated id gets a full year on day one.
- **L/F/S counts**: `MAX_OPEN_PER_AUTHOR` caps open cases, not total. Post, close, repeat.
- **Sybil**: keys are free, so every trick above can be repeated with N keys.

## Rules

- **Facts, not a score.** No number and no leaderboard. The app lists plain facts about a key ("conocido por 3 personas
  que vos conocés", "miembro verificado de la red misionmascota.org"), each one checkable on this phone.
- **Blame the author.** Content signed by A is A's, whoever carried it. A carrier is never penalized in anything that
  travels. Its record of what it brought that I rejected stays on my phone.
- **Unknown is neutral.** A new key gets no friction: no blur, no hiding, no lower placement. Trust only breaks ties,
  weighs votes and decides the blur (below). A first-time family's lost dog must reach everyone.
- **Reports are local**, except two: the site's moderators (tombstones, which remove content) and vetted members
  (flags, which blur and never remove).
- **Nothing self-reported counts.** Every fact is signed by someone other than the key it describes (a peer, the site,
  the other side of a reunion), or observed by this phone itself.
- **Privacy.** Who met whom is not gossiped. Meeting receipts travel only with the subject's own cases, chosen by the
  subject, at ISO-week resolution.

## Pieces

### Signed handshake

`Hello` and `Request` get a 16-byte random nonce `n`. Each side proves its key by signing the other side's nonce:

- B's reply `Hello` (`t: 'r'`) carries `ps = sign(['h', 1, nA, pkB, pkA])`.
- A's first `Data` after the reply carries `ps = sign(['h', 1, nB, pkA, pkB])`.

A peer is **authenticated** once its proof checks. An older phone sends no nonce or proof, so its cases still import
with `via` anonymous and it produces no receipts. A single case read from a QR has no handshake and is anonymous too.

**Case files** (sent mine, answer to a request link) are signed by whoever packed them: `pk` plus
`ps = sign(['f', 1, pk, [c, vt, kn, f]])` in the bundle (gallery bytes left out, they are checked against the signed
gallery records). It names the packer, not a live meeting, so a file produces no receipts.

### Provenance and undo (`via`)

When a case first arrives on this phone it records, locally and never signed or sent:

```ts
via: { s: string; p: string | null; k: 'peer' | 'anon' | 'file' | 'site' } // sync session id, peer key if proven, kind
```

Later versions of a case that arrive through other sessions leave `via` alone: it always names the session that brought
the case first.

- **Undo a session**: deletes every case whose `via.s` is that session, unless it is mine or followed. Updates to cases
  this phone already held stay, because their author signed them and they carry no new author.
- **Undo one author in a session**: the same, only that author's cases.
- **Block an author**: deletes all of their cases (mine never), votes and knocks, and refuses them from now on.
- Undone cases are remembered (kv `dropped`, id → version and expiry, 3000 at most) until they would expire, refused in
  `applyIncoming` and added to the "what I have" Bloom filter, so peers stop offering them.
- Sessions are kept 30 days, 60 at most (kv `sessions`: id, time, peer, kind, how, case ids).
- Carrier hygiene: kv `carriers`, per proven peer key, cases it brought first and how many of those I undid or blocked.

### Block (author, local)

The existing `blocked` list (`knocks.ts`) covers cases too: a blocked key's cases are deleted and refused in
`applyCases`, and its votes and knocks are ignored. The cap stays at 500. "Reportar" without a site connection
means block plus hide.

### Sync summary

After every sync or file import: "Recibiste N casos de M autores". Each author is listed with a count and the actions
**Ver ficha** (the person's page) / **Deshacer** / **Bloquear** (asks once more). Authors with a tombstone or member flag come
first and blurred (phase 3+). New authors who brought more than 5 cases come first and are marked. A single
**Deshacer todo** undoes the session. The same summaries stay in Ajustes → Casos recibidos for 30 days.

### Contacts

Local only, never travels: a name I give a key can't be imitated by someone picking a name. In the backup.

- **Name** (free text) and **trust** are separate: naming a key says nothing about trusting it. Trust is *Confío* /
  *Sin opinión* / *Bloqueada*. Bloqueada is the block list. Only *Confío* will seed phase 4.
- **Validation**: *nombrado* (I typed a name: proves nothing), *visto en persona* (the key passed the signed handshake
  in a live sync with me; set automatically), *verificado* (we compared the verification code face to face).
- **Verification code**: 16 digits, in groups of four, from SHA-256 of the raw key (about 53 bits). The 6-character key
  prefix shown before took hours on a GPU to imitate. Unnamed keys show as "Persona" plus the first 8 digits, to tell
  them apart; verifying means comparing all 16.
- **Where names show**: wherever a key does: case page ("Publicado por …", "Te lo pasó …"), case cards (only named
  contacts, "por Ana ✓"), sync summary, Ajustes → Casos recibidos, knocks, blocked list. Home order is unchanged.
- **Created from**: the post-sync question "¿Con quién compartiste?", the sync summary, the case page, knocks, the
  blocked list: each links to the person's page.
- kv `contacts`: `{pk: {name, trust, met?, verified?, note, t}}`, 1000 at most (keys only met go first). A new key
  for someone I know (lost phone) is a stranger until I name it; nothing is carried over.

### Person page (was "person page")

One page per key, `#/persona/<pk>`, named or not, opened from every place a key shows. It replaces
`Ranking.svelte`. It holds the contact (name, trust, validation, code, note) and facts, each shown only when present:

| Fact | Source |
|---|---|
| Miembro verificado de la red misionmascota.org desde {mes} (· {org}) | Site attestation, member tier |
| N casos verificados · M reencuentros en misionmascota.org | Site attestation |
| Conocido por N personas que vos conocés · por N miembros verificados | Meeting receipts (see "Counting receipts") |
| M reencuentros confirmados por la otra parte | Co-signed reunions |
| Acertó en N comparaciones | "Puede ser" votes on pairs later co-signed as reunited |
| Contenido removido por moderación (N) | Tombstones |
| Marcado por N miembros | Member flags |
| Te llegó por primera vez el {fecha} | Earliest `rx` of their cases on this phone (observed, not claimed) |
| Trajo N casos; deshiciste o bloqueaste X | Carrier hygiene, local, shown only when the key acted as a carrier |
| Bloqueado por vos | Local block list |

The sheet ends with **Bloquear**, **Deshacer lo que trajo**, **Reportar a misionmascota.org** and a fixed line:
"Misión Mascota nunca pide dinero por un reencuentro."

### Meeting receipts

After an authenticated sync, each side signs a receipt for the other and sends it in the same `Data`:

```
['m', 1, signerPk, subjectPk, isoWeek]   // isoWeek: "2026-W50"
```

The subject keeps the receipts others signed for it (kv `receipts`, newest per signer, 200 at most). Its phone attaches up
to 16 of them to its own author bundle (below). Nobody else stores or forwards receipts except inside that bundle.

### Author bundle

The bundle is per author, not per case, so it travels once per message: `Data.tb?: Bundle[]`. Older phones ignore it.

```
Bundle = [subjectPk, attestations: AttWire[], receipts: ReceiptWire[]]
```

- Attestations (about 150 B) travel everywhere, QR included.
- Receipts (about 1.5 KB for 16) travel only on a direct link and in case files, never in QR.
- Carriers keep the newest bundle of each author whose cases they hold (store `bundles`, keyed by author). The bundle is
  dropped once no case of that author is left.

### Counting receipts

A receipt counts only if its signer is a key **this phone met** (authenticated session in kv `sessions`, or a receipt it
signed) **or a key with a valid site attestation**. A member's receipts count for at most 10 distinct subjects per ISO
week (first 10 by key order). Beyond that they are ignored. Receipts signed by a revoked key after its revocation time
are ignored.

### Site attestations

Signed by a site operational key, valid 90 days, renewed online by the holder:

```
['a', 1, pk, { verified: n, reunited: m, member?: { since: 'YYYY-MM', org?: string } }, t, opPk]
```

- `verified`: posts published from this key and confirmed by email (`publish.ts` flow).
- `reunited`: those posts the email-verified owner closed as "reunido".
- `member`: granted after the team's interview (below).
- Fetched by the holder with a signed request: `POST /api/v1/app-trust/attestation`.

### Vetted members

- **Linking**: Ajustes → "Soy de la red" → vincular. The phone signs a link request, the person logs in on the site,
  and the team approves after its interview in the admin panel. The next attestation carries `member`.
- **Organizations**: one key per volunteer, with `org` naming the group. Removing a volunteer revokes one key.
- **Anchors**: a member's receipts count without my having met the member (cap above).
- **Flags**: a member can flag a case. The flag is gossiped like a vote and travels with the member's attestation:
  ```
  ['f', 1, caseId, v, reason, t, memberPk]
  ```
  It is valid only while the member's attestation is. Effect: "Marcado por N miembros" plus a blurred photo. Nothing is
  deleted. Flags expire after 60 days and stop counting when the case changes version.
- **Lost phone**: the member logs in on the site from the new phone. The site attests the new key and revokes the old
  one. Key succession happens only through the site, never as a key signing its own successor.
- **Opt out of the badge**: a member can hide the badge on their cases. The attestation still counts for receipts.

### Co-signed reunions

From a match, the owner of the lost case taps "Reunido con este caso". That builds `['u', 1, lostId, foundId, t]`
signed by the lost case's author. The keeper confirms by signing the same tuple (by knock reply or at the next sync).
Only a record with both signatures counts. It travels in `Data.ru` and is kept while either case is held.
Closing a case as reunido stays one-sided, as it is today. The co-signed record exists only as a fact for the person page.

### Moderation tombstones

- **Keys**: a root key compiled into the app, kept offline. It signs operational keys:
  `['k', 1, opPk, from, until]`. Tombstones and attestations are signed by an operational key and travel with its
  certificate.
- **Record**: `['x', 1, kind, target, reason, t, opPk]`
  - `c`: a case id. The case is deleted and refused.
  - `p`: a photo SHA-256. Any case whose thumbnail, HD or gallery digest matches is refused, whatever key signs it.
  - `a`: an author key. All its cases are deleted and refused. With reason `revoked`, its attestation is void and its
    receipts after `t` are ignored.
- **Travel**: gossiped like votes (Bloom `xb` in Hello/Request, `xt` in Data), and fetched online from
  `GET /api/v1/app-moderation/tombstones?since=`. Checked at `fromWire`, before anything is stored.
- **Report to the site**: person page / case menu → "Reportar a misionmascota.org". This needs a connection and sends
  `POST /api/v1/app-moderation/reports` with the case id, version, author, photo digests, a reason and the reporter's key,
  all signed. **Never the photo bytes**: the site fetches what it needs from the author's published copy or asks the reporter.
- **Appeals**: none in the app. The person page's "contenido removido" links to the site's contact page.
- Tombstones of kind `a` and `p` are kept 1 year, `c` while the case could still travel (`exp` + 30 days).

## Phase 1: provenance and undo (client only)

- Signed handshake (`n`, `ps`) in Hello and Data. Old phones keep working, their sessions stay anonymous.
- Signed case files.
- `via` on first arrival, kv `sessions`, session undo, author undo, `dropped`, `carriers`.
- Block extended to cases, votes and knocks.
- Sync summary screen after every sync and file import, and the list in Ajustes.
- Done: `lib/provenance.ts`, `components/SyncSummary.svelte`, `sync.ts` (`n`, `ps`, `via`, skipped cases), `bundle.ts`
  (`pk`, `ps`), `votes.ts` (blocked voters), `pages/Sync.svelte`, `pages/Settings.svelte` (Casos recibidos),
  `test/provenance.test.ts`. `sessions`, `dropped` and `carriers` travel in the backup (merged, never doubled).

## Phase 2: person page, contacts, ranking removed

- Delete `ranking()`, `pointsOf`, `MAX_DAYS` and `pages/Ranking.svelte`, plus their entry in Ajustes and the README row.
- Person page with the facts available so far: cases published here, first seen, carrier hygiene, block. Its actions.
- Contacts: names, trust, validation levels, verification code.
- Done: `lib/contacts.ts`, `pages/Person.svelte`, `pages/Contacts.svelte` (`#/contactos`, old `#/ranking` lands there),
  `components/PersonChip.svelte`, `components/NameAsk.svelte`, `provenance.ts` (`markMet`, `undoCarrier`),
  `app.svelte.ts` (`contacts`, `blocked`, `setContact`, `setTrust`), backup, `test/contacts.test.ts`.

## Phase 3: moderation (needs the site)

- Root and operational keys, tombstone record, Bloom `xb` / `xt`, online fetch, refusal in `fromWire`.
- Report button. Site side: reports queue in the admin panel, tombstone issuing.
- Person page: "contenido removido por moderación".
- Done, with these changes to the plan above:
  - **Signed text, not CBOR.** Certificates and tombstones are signed as text lines (`mm-moderation/1`, like
    `AppCaseSignature`): cbor-x writes big integers as floats, which PHP would have to copy exactly.
    Certificate: `PREFIX, k, op, from, until`. Tombstone: `PREFIX, x, kind, target, author or "", reason, t, until, op`.
    The wire is a plain object `{kind, target, au, reason, t, until, op, sig, cert: {from, until, sig}}`.
  - **Reports carry the content, to the site only**: the case as the reporter saw it (`reportDocument`: fields, author,
    version, public contact, links) and up to 6 thumbnails. Signed `report`: case JSON SHA-256, photo SHA-256s, reason,
    note SHA-256. The site computes each photo's digest itself (first 16 bytes of SHA-256, hex) for photo removals.
    Reporting drops the case here at once (kept out like an undo), and can block its author.
  - **No lifting.** Tombstones last 365 days.
  - Refused where cases are checked: `applyIncoming` (skipped), `delta` (my own removed cases stay on my phone but never
    travel), and at start (`enforceTombs`). Checked before the cases of the same message or file.
  - Pulled at start and on reconnecting, at most every 6 h (kv `tombSince`, `tombAt`). Up to 10 per QR exchange, all on
    a direct link and in files (`xt`, outside the packer's signature: each tombstone checks itself).
  - App: `lib/moderation.ts`, `components/ReportCase.svelte`, `config.ts` (`MODERATION_ROOT`, from
    `VITE_MODERATION_ROOT`; empty obeys nothing), `scripts/moderation-root.mjs`, `test/moderation.test.ts` (with a
    tombstone signed by the site's PHP code as fixture).
  - Site: `AppModeration`, `AppModerationKey`, `AppModerationController` (`POST /api/v1/app-moderation/reports`,
    `GET …/tombstones?since=`), admin `/admin/app-movil/denuncias` (permission `moderate app content`: root, admin,
    moderator), `MobileAppSettings::acceptReports`, `app:mobile-moderation-key`, `app:purge-app-reports` (daily).

### Setting up the keys

1. On your own computer: `node scripts/moderation-root.mjs gen ~/somewhere-offline/mm-root.json`. Put the public key
   it prints in `VITE_MODERATION_ROOT` for the app build (or as the default in `src/lib/config.ts`).
2. On the site: `php artisan app:mobile-moderation-key --new`. Put the seed in `MOBILE_APP_MODERATION_KEY`.
3. On your computer again: `node scripts/moderation-root.mjs sign ~/somewhere-offline/mm-root.json <public key> 365`.
   Put the output in `MOBILE_APP_MODERATION_CERT`. Before it expires, repeat 2–3.
4. Deploy the site: migrations, settings migrations, `RolesPermissionsSeeder`.

## Phase 4: meeting receipts

- Receipts issued after authenticated syncs, kv `receipts`, author bundle `tb` (receipts on direct link and in files
  only), store `bundles`, counting rules.
- Person page: "conocido por N personas que vos conocés".
- Done: `lib/receipts.ts`, `test/receipts.test.ts`, `sync.ts` (`mr` in Data and Want, `tb` per batch), `bundle.ts`
  (`tb`), `pages/Sync.svelte`, `pages/Person.svelte`, backup (receipts about me). Details:
  - Receipt `['m', 1, signer, subject, isoWeek]`, CBOR-signed like votes. Each phone sends its receipt in the first
    message after the peer's key proved itself: A in its data (QR or direct), B in its QR data, or on a direct link in
    the photo round's `w` (B's case batches leave before A's proof arrives). Phones without the photo round get none
    from B.
  - Kept only from the key that proved itself in that sync, naming me, from this week or the last; one per signer,
    newest; 200 at most; 52 weeks.
  - Bundles are `[subject, receipts]`, at most 16, per batch for the authors in it. Carriers keep the fresher bundle
    per author they hold cases of (kv `bundles`, 2000 at most, dropped at start once the author's cases are gone).
  - Counting: signers who are contacts I met in person or trust ("Confío"). Only named doesn't count.
  - Person page: "La conocen en persona N personas que vos conocés" with their names; my own page counts receipts
    about me.

## Phase 5: site attestations and reunions

- Attestation record and its renewal endpoint; it travels in the bundle (QR included).
- Co-signed reunions (`ru`) and vote accuracy.
- Person page: verified and reunited counts, reunions confirmed, comparisons right.
- Split in two releases. **5a, co-signed reunions: done** (`lib/reunions.ts`, `components/ReunionAsk.svelte`,
  `test/reunions.test.ts`). 5b, site attestations: done (below). 5a decisions:
  - The owner of a lost case taps "Nos reencontramos con este caso" on a candidate (found or seen, by another key, not a
    site post). That signs `['u', 1, a, b, auA, auB, t]` (a < b, like votes) and closes the case as reunited, as before.
    Wire `[record, sigA, sigB]`, a missing signature is null.
  - It travels like a vote, not by knock: Hello/Request `rb` (Bloom of `pair@t#signatures`, so the second signature
    travels too), Data `ru` (after the cases; 10 per QR), case files, backup. Kept only where the phone holds one of the
    cases and each case it holds was written by the key the record names; blocked keys left out; 2000 at most; dropped
    at start once neither case is held.
  - The other author sees "Dicen que tu caso … se reencontró con …: ¿confirmás?" on Home and on the case page. Sí signs,
    then offers to close their case as reunited in one tap. No hides it for good (kv `reunionNo`).
  - Same pair, different records: the one with more signatures wins, then the older.
  - Shown: the case page ("Reencuentro confirmado por las dos partes" or "falta que la otra parte lo confirme"); the person
    page ("N reencuentros confirmados por la otra parte"; "Acertó en N comparaciones": its "Puede ser" votes cast before
    the record was started, on pairs both sides confirmed). Two keys of one person can still confirm each other: these
    are facts about keys, and the reader weighs them with the receipts and contacts beside them.
- **5b, site attestations: done** (`lib/attest.ts`, `test/attest.test.ts` with a PHP-signed fixture; site
  `AppTrust`, `AppTrustController`, `POST /api/v1/app-trust/attestation`). Changes to the plan above:
  - Signed as text like tombstones, by the **same operational key and certificate**, prefix `mm-attest/1`:
    `PREFIX, key, verified, reunited, member, issued ms, until ms, operational key`. `member` is "" until phase 6 (the
    app refuses anything else for now). Wire `{pk, verified, reunited, member, t, until, op, sig, cert}`.
  - Valid 90 days (never past the certificate). The site answers 404 when the key has no verified post or was removed
    (`a` tombstone); the app then forgets its own. A removed key's attestation is ignored on phones too.
  - Fetched with a request signed by the key (`attest`, no fields): at start and on reconnecting when mine is missing or
    a week old (at most one try a day), and right after a publication is verified or closed.
  - Travels in `Data.ta` beside the author's cases (2 per QR exchange; per batch on a direct link) and in files
    (`ta`), not inside the receipt bundle. Carriers keep the newest per author they hold cases of (kv `atts`).
  - Counting receipts: signers with a valid attestation on this phone are shown apart from people I know: "Y la
    conocen en persona N personas con casos verificados en misionmascota.org". Person page: "misionmascota.org: N
    casos verificados por mail · M reencuentros (constancia firmada por el sitio, del …)".

## Phase 6: vetted members

- Member tier in the attestation, "Soy de la red" linking, admin approval, org label, badge opt-out.
- Linking builds on the staff link (docs/staff.md): same typed-code flow and account device list, adding the phone key.
- Member receipts as anchors (10 per week cap), member flags, revocation through `a`/`revoked` tombstones, key
  succession through the site.

## Open

- Exact caps: 16 receipts per bundle, 10 member subjects per week, 200 stored receipts. Tune after phase 4 data.
- Whether trust should weigh votes in `voteBoost` (for example, votes from keys with no facts count half). Not in any phase yet.
- Site contact page for appeals, and the wording of report reasons.
