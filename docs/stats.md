# Usage statistics: network growth and case spread for misionmascota.org

Decided 2026-12-11. The app sends a small daily report to misionmascota.org so the organization can judge adoption
(how many phones, how many come back), network health (how phones meet and swap) and how many cases move between
phones and how fast, over time and across the map. On by default, one switch in Ajustes turns it off.

This is apart from carry receipts (docs/spread.md): those are signed edges between phone keys for site-linked cases
and light velitas. Stats are unsigned, carry no phone key, cover every case and light nothing.

## Rules

- **Random stats ID, never the phone key.** On first report the phone draws 16 random bytes (kv `stats:id`), kept for
  the life of the install. It never travels phone to phone, is never signed, never goes in backups or case files.
  The site cannot join it with carries, attestations, sightings, publishes or the staff link. Restoring a backup on a
  new phone starts a new ID (counts as a new install; accepted).
- **No location prompt.** Location comes from what the phone already knows, coarsened to a province and a geohash-4
  cell (about 20 to 40 km), tagged by where it came from (`s`):
  - `zone`: the area in Ajustes (radius centre, or province only);
  - `own`: the median point of my open cases;
  - `derived`: the median province and point of the active cases I hold (they came from people near me);
  - none: nothing to go on; the report goes without `g`.
- **Hashed case IDs, site salt, yearly.** Case IDs travel as `h = b64url(SHA-256(salt ‖ caseId)[0..8])`. The salt
  comes from the site's config (`stats_salt: {id, s}`) and changes once a year, so the site can rebuild each case's
  reach within a year but not link years. The site can hash IDs it knows (`mm:<pet>`, published cases) and join them
  with its posts. A case's spread breaks across the yearly change; accepted.
- **Daily, with a backlog.** Counters add up locally through the local day. The day's report is closed the first
  time the app runs on a later day and queued (kv `stats:queue`, at most 30 days, oldest dropped). The queue is sent
  when online and the site's config says `stats: true`, at most once an hour. Phones that go weeks without data still
  count.
- **Case set: arrivals daily, full set weekly.** Each report lists the cases that first arrived on this phone that
  day (hash, source, kind, how). The first report of each ISO week also lists every active case held (capped at
  3000, newest first). Arrivals give spread speed; weekly sets give current reach, which falls as phones drop cases.
  Site imports (`mm:<id>`) count too, tagged `src: 'mm'`.
- **Unsigned, estimates.** Anyone can post a report, so the numbers are estimates and the dashboard says so.
  Defences: throttle by IP and stats ID, site-side outlier drops, and three quality flags the phone works out itself
  (no join needed): `att` (holds a site attestation), `met` (holds meeting receipts from 2 or more keys), `pub` (has
  published a case on the site). The dashboard can show "trusted phones only".
- **Off means nothing.** Turning the switch off sends no further request, deletes the queue and today's counters,
  and forgets `stats:id`. Turning it on again starts a new ID.
- **Default on, told once.** On for new and existing installs. New installs see a line in the intro. Existing
  installs see a one-time Home card ("Mandamos estadísticas de uso a Misión Mascota…" with "Ver qué se envía",
  "Apagar" and "Entendido"); nothing is sent until the card has been shown once (kv `stats:told`).
- **Transparent.** Ajustes → Funciones con internet → "Estadísticas de uso" (beside "Constancias de la red") has "Ver qué se
  envía": the next queued report and the last sent one, as JSON.

## Wire

`POST /api/v1/app-stats/reports`, JSON, no signature:

```jsonc
{
  "id": "<stats id, b64url 16 B>",
  "salt": "<stats_salt.id the hashes were made with>",
  "reports": [ /* ≤ 30 */ {
    "d": "2026-12-11",                 // local day
    "v": "1.42.0",                     // app version
    "g": { "p": "Buenos Aires", "c": "69y7", "s": "zone" },   // optional; province in MEIDAM spelling
    "u": { "open": 1, "pwa": 1, "os": "android", "notif": "granted" },
    "n": { "sync": { "qr": 0, "rtc": 2, "file": 0, "link": 1 }, "peers": 2, "contacts": 14,
           "att": 1, "met": 1, "pub": 0 },
    "c": { "held": { "me": { "L": 1 }, "mm": { "L": 210, "F": 95, "S": 12 }, "peer": { "L": 40, "F": 22, "S": 30 } },
           "created": { "L": 0, "F": 0, "S": 1 }, "received": 37, "sent": 52,
           "reunited": 0, "closed": 0, "imported": 30 },
    "e": { "votes": 3, "knocksOut": 0, "knocksIn": 1, "followed": 12, "volunteer": 1,
           "family": 1, "keeper": 0, "matches": 2 },
    "a": [ ["<h>", "peer", "L", "rtc"], ["<h>", "mm", "F", "import"] ],   // first arrivals that day, ≤ 3000
    "w": [ ["<h>", "peer", "L"], ["<h>", "mm", "F"] ]                     // only in the week's first report, ≤ 3000
  } ]
}
```

- `held`: active (`st === 'A'`) cases at the close of the day, by source then kind (L lost, F found, S seen).
- `sent`: cases this phone gave in syncs that day. `received`: first arrivals (length of `a` before the cap).
- `a[3]` (how): `qr`, `rtc`, `file`, `link` (request link), `import` (site), `me` (created here).
- `peers`: distinct keys that proved themselves in a live sync that day, as a number only.
- Answer: `{ "done": ["2026-12-11", …], "stored": 1 }`: `done` lists the days stored, already held or refused for good;
  the phone drops those from its queue. 503 while `acceptStats` is off, 409 for a salt that is not taken any more (the
  phone asks the config again within 10 minutes).
- The phone hashes its whole queue with the salt current when it sends, so the previous salt only matters for a
  batch hashed just before the change.
- The picture of the phone (held, followed, contacts, flags, location) is taken when the day is closed, which is the
  first run on a later day, not at midnight.

Config additions (`GET /api/v1/app-cases/config`): `stats: boolean`, `stats_salt: { id: "2026", s: "<b64url 32 B>" }`.
With `stats` false or missing the phone keeps counting and queueing (30 days) but sends nothing.

## App

- `src/lib/stats.ts`: stats ID, day counters (kv `stats:day`), `bump(path, n)`, `closeDay()`, queue, `pushStats()`,
  geohash-4 and location source, hashing. Hooks where events happen: sync.ts (sync by transport, sent, peers),
  db.ts `putCase` first arrival (arrivals), mm.ts import, votes, knocks, follow, match notifications, close/reunite.
- Settings: `stats: boolean` (default `true`).
- UI: toggle and "Ver qué se envía" in Settings, the intro line, the one-time Home card.
- Runs with the other online jobs (spread.ts cadence): at start, on reconnecting, coming back to the foreground.

## Site (misionmascota)

- `MobileAppSettings::acceptStats` (off at deploy) and `statsSalt` / `statsSaltId` (rotated each January 1 by a
  scheduled command, previous year's kept for late backlogs until January 31). Config gains `stats`, `stats_salt`.
- `POST /api/v1/app-stats/reports`, throttle `mobile-app-stats`. `App\Services\MobileApp\AppStats`.
- Tables:
  - `app_stat_reports`: `stats_id`, `day`, `week`, `version`, `os`, `pwa`, `province`, `cell`, `geo_source`, flags,
    one column per counter, `held_by` (json), `first` (the ID's first report), `suspect`; unique (`stats_id`,
    `day`), first wins.
  - `app_stat_arrivals`: `salt_id`, `case_hash`, `day`, `week`, `src`, `kind`, `how`, `stats_id`, `province`,
    `cell`; unique (`stats_id`, `case_hash`, `salt_id`): a case arrives on a phone once.
  - `app_stat_holdings`: `salt_id`, `case_hash`, `week`, `src`, `kind`, `stats_id`, `province`, `cell`.
- Refused for good (answered as done, not stored): days more than a day ahead or older than 31 days. Malformed case
  entries are skipped one by one. A salt id that is not this year's (or last year's in January) gets 409.
- Abuse: throttle 120 a minute per address and 6 an hour per stats ID. A new stats ID past the first 100 new ones
  from one address in a day is kept but marked `suspect` and left out of every figure. Both limits are high because
  mobile carriers put many phones behind one address; the address itself is not stored (a hashed cache counter).
- Retention: raw rows 13 months; every Monday `app:rollup-app-stats` sums whole weeks past that into
  `app_stat_weekly` (week × province × metric: phones, fresh, syncs, received, sent, created, reunited,
  cases_moving) and deletes them. Cells are not kept past 13 months.
- Salt: `app:rotate-app-stats-salt` every January 1 at 00:05.
- Staff dashboard (admin, next to the mobile app settings), with "trusted phones only" and "estimate" labels:
  - **Growth:** daily and monthly active phones, new IDs, 7- and 30-day retention cohorts, by version and platform.
  - **Network:** syncs per day by transport, peers per active phone, share of phones with `att`/`met`/`pub`.
  - **Case spread:** cases moving per week, reach distribution (phones per case), median days to reach 10 phones,
    top cases by reach (joined with the post for `mm` and published cases).
  - **Map:** active phones and case arrivals per province and per cell for one week, picked from the last 26.
    Tables with bars, not a drawn map (no map library in the admin yet).

## Done

- App: `src/lib/stats.ts`, `components/StatsNotice.svelte`, the toggle and "Ver qué se envía" in Ajustes →
  Funciones con internet, the intro text. Tests: `test/stats.test.ts`.
- Site: `App\Services\MobileApp\AppStats`, `AppStatsDashboard`, `API\V1\AppStatsController`,
  `Admin\AppStatsController` (`/sistema/app-movil/estadisticas`), `StoreAppStatsRequest`, the two commands, the
  switch in App móvil. Tests: `tests/Feature/MobileApp/AppStatsTest.php`. The hash is pinned on both sides
  (`mm:4242` under the test salt → `YPS7JyW46tc`).

## Open

- Whether to show any aggregate publicly later (not now: admin only).
- Privacy policy text on the site must mention the stats before `acceptStats` is turned on.
