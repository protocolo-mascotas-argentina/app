# Roles: family, keeper, volunteer

The app serves three kinds of people. **Family** lost their pet and looks among found and seen posts. **Keeper**
(tránsito) found a pet, keeps it for now, and looks among lost posts for the family. **Volunteer** helps both: browses,
checks, votes and tracks the cases they care about.

## Rules

- **Derived, not chosen.** Each open lost case of mine makes this phone a family for that case; each open found case
  makes it a keeper. A phone can be both at once. Volunteer is the only switch (intro, Ajustes), phone-wide.
- **Emphasis only.** A role changes default filters, order, Home sections and wording. Every feature stays reachable
  by every role.
- **Local only.** Roles never leave the phone: no wire field, no signature. Same footing as follow and "revisado".
- **Seen is no role.** Posting a seen case is a quick action for anyone; afterwards the app offers volunteer mode.
- **Validating is voting.** Volunteers validate with the existing "Puede ser" / "No es" votes; no new flags.

## Phase 1: derived roles

- Intro card "¿Qué te trae?": Perdí / Encontré / Vi uno suelto / Quiero ayudar / Solo miro. The first three open the
  case form with the kind preset (`#/nuevo?tipo=L|F|S`); "Quiero ayudar" turns volunteer on.
- **Scoped list** (`lib/roles.ts`). For one of my open lost/found cases, Home's list defaults to:
  - kinds: lost → found + seen; found → lost;
  - same species;
  - place: within 50 km of the case's map point, else its province, else anywhere;
  - date: lost → from 3 days before the lost date; found → lost cases dated up to 3 days after the found date.
  Each part shows as a removable tag. Touching a kind or species chip drops that part of the scope.
- **"Buscando para"** chip row when I have an open lost/found case: one entry per case, plus "Todos" ("Ayudar" for
  volunteers). Auto picks the case with the newest comparison, else the newest case. The pick sticks (`seekFor`).
- When I close a case (reunido / desisto) and none of mine stays open, the app offers volunteer mode.

## Phase 2: volunteer

- "Needs help" queue first on Home, for the zone in Ajustes: no comparisons yet, no sign of life lately, new in the
  last 48 h, comparisons nobody voted on (later: keep-until date close).
- Private notes and a status per followed case (por revisar / contactado / en seguimiento / cerrado para mí), in kv
  apart from the cases like `checked`, in the backup, pruned with the case. Setting a status follows the case.
  "Revisado" stays as is.
- Bulk follow ("Seguir todos (N)") on a filtered list; cap 200 followed.
- Incremental matching: re-score a followed case only when it or new candidates arrive.
- Notifications: daily digest; immediate only for score ≥ 90 or another phone's "Puede ser" on a tracked case.
  The digest goes out the first time the app runs after 9:00 (no background wake-up yet). The badge on Casos counts
  only what would notify at once.
- Done: `lib/needs.ts`, `lib/track.ts`, `lib/rematch.ts`, `lib/digest.ts`, `pages/Tracked.svelte` (`#/seguidos`).

## Phase 3: fostering

- Foster record `['o',1,id,until,adopt]`, a new wire element signed apart from the case, on found cases only. Older
  phones ignore it.
- "Can keep until" date (feeds the volunteer queue). "Needs a new home": only the keeper sets it; after 30 days
  without a family the weekly heartbeat asks "¿Busca hogar?". The case keeps matching lost cases.
- Phone-only for now; see `site-publish-requirements.md` for the future site field.
- Done: `wire.ts` (`fosterTuple`, element 10 of the wire), `lib/foster.ts`, `components/AdoptAsk.svelte`. The "¿Busca
  hogar?" question is its own card next to the weekly heartbeat (Home and the case page), not a notification;
  "Todavía no" holds 30 days. Flagging it re-signs the case, which counts as a sign of life.
