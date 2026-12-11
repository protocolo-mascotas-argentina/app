# Publishing from the app: what misionmascota.org also refuses

The app checks these before it sends a case (`publishProblems` in `src/lib/publish.ts`), but the site is the real
gate: an older app, or a hand-made request, could still send a case without them. The site refuses the same in
`App\Http\Requests\MobileApp\StoreAppCaseRequest` (misionmascota 83a128dc, 2026-12-08), with the app's words, so
the app shows the site's own message when it gets a 422. Change both together.

Already refused by the site: no photo, no name on a lost case, a description under 30 letters, no province.

Added on the site:

| Field in the `case` JSON | Rule | Why |
|---|---|---|
| `size` | required, 1..5 | Heaviest trait in the comparison (100 of 535). Without it the post cannot be compared fairly. |
| `colors` | at least one palette hex | Second heaviest (90). Same reason. |
| `sex` | on `kind: "L"`, `M` or `F` only (not `U`) | An owner knows the sex; a wrong or missing one changes who gets compared. Found cases may stay `U`. |
| `city` | required, non-blank, even when `lat`/`lng` are sent | The site lists and searches posts by locality; coordinates alone leave the post without one. |
| `photos[]` | at least 3, still 3 after the site drops repeated pictures (lost and found alike) | One photo rarely tells two animals of the same colour apart, for people or for photo comparison. Added 2026-12-11; the phone counts the main photo plus the gallery (`photoCount`). |

The date (`date`, lost_at / found_at) cannot be validated beyond "not in the future": the app makes the family
confirm it in words before sending, and nothing about that travels. If the site wants proof later, add a signed
field rather than trusting an unsigned flag.

## Telling the family before it is too late

Saving a case on the phone never publishes it on the site, so the app says what is missing wherever the family looks:
the case form lists the gaps live under "misionmascota.org" (each one jumps to its field), the case page shows them
in place of the publish button, and the home list keeps a one-line reminder per open case of mine (`SiteAsk`,
`siteNudge`): missing data, ready to send, code not typed yet, or failed. "No publicarlo" silences the reminder for
that case (`pubSkip:<id>` in kv), not the case page.

On the phone, saving a case asks for less (size, one colour and an explicit choice of sex, `U` allowed): enough to
compare it, not enough to post it for people to read.

## Future: foster fields (not sent yet)

Found cases on the phone may carry a foster record (`wire.ts` `fosterTuple`, docs/roles.md): `keep`, the last day
the keeper can foster the animal (YYYY-MM-DD), and `adopt`, set by the keeper when it needs a new home should no
family turn up. They travel phone to phone, signed apart from the case, and are **not** sent to
`POST /api/v1/app-cases` today: the site has no field for them and MEIDAM-AR 0.3.0 defines none. When the site adds
them, send both in the `case` JSON of found cases only, and treat `adopt` as the keeper's word, never inferred.

## Future: links to other platforms (not sent yet)

Any case on the phone may carry a links record (`wire.ts` `linksTuple`, `lib/links.ts`): up to 5 addresses of posts
about the same case on Facebook, Instagram, TikTok, X, YouTube, Threads, a WhatsApp channel or any other https site,
each in a clean form (https, main host, trackers dropped, at most 200 characters). Only the author sets them; they
travel phone to phone, signed apart from the case, and are **not** sent to `POST /api/v1/app-cases` nor
`POST /api/v1/app-sightings` today: the site has no field for them and MEIDAM-AR 0.3.0 defines none. When the site adds
them, behind a `links: true` flag in `GET /api/v1/app-cases/config`, send the list as-is in the `case` JSON and show
links to unknown hosts with their full address. Share buttons of Facebook and TikTok hand out redirect links
(`facebook.com/share/p/…`, `vm.tiktok.com/…`) the phone cannot resolve; a site-side resolver could turn them into
permalinks, which would make duplicate detection work across shares.
