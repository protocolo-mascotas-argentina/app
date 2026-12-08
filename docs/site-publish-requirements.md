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

The date (`date`, lost_at / found_at) cannot be validated beyond "not in the future": the app makes the family
confirm it in words before sending, and nothing about that travels. If the site wants proof later, add a signed
field rather than trusting an unsigned flag.

On the phone, saving a case asks for less (size, one colour and an explicit choice of sex, `U` allowed): enough to
compare it, not enough to post it for people to read.
