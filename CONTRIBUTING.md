# Contributing

Thanks for helping reunite pets with their families. Bug reports, fixes and ideas are welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so the approach can be agreed on.
- Issues and pull requests go to https://github.com/protocolo-mascotas-argentina/app.
- Security problems are reported privately, not in an issue: see `SECURITY.md`.
- Contributions are accepted under the project's license, AGPL-3.0-or-later (see `LICENSE`).

## Setup

```sh
npm install
npm run dev     # http://localhost:5173
npm run check   # types
npm test        # unit tests
```

`README.md` explains how the app works and which file does what.

## Rules that matter here

- **The interface is in Spanish (es-AR)**, voseo included ("tocá", "guardalo"). Code, comments and commit messages are
  in English.
- **Older phones must keep working.** Phones run whatever version they last loaded and swap data with each other for
  months. Never change the meaning or order of an existing wire element. Add new data as a new trailing element or a new
  optional field that older versions ignore, and keep accepting what older versions send. Say in the pull request how
  you checked this.
- **No server.** A feature must work with phones alone. misionmascota.org can add to it (import,
  publishing, the knock relay) but never be needed.
- **Privacy by default.** Nothing about a person leaves the phone unless they choose it, and they are told before it
  cannot be taken back.
- **Keep it small.** Dependencies need a good reason. The app must stay fast on cheap phones and slow connections.
- Field codes follow the MEIDAM-AR standard: https://misionmascota.org/desarrolladores/estandar

## Pull requests

The GitHub repository is a mirror of the one the app is deployed from. A maintainer merges an accepted pull request
there, and the change comes back to GitHub through the mirror.

- Keep `npm run check` and `npm test` passing. Run both before opening the pull request; CI runs them again before
  the merge.
- Add or update tests for logic in `src/lib/`.
- One topic per pull request. Commit messages follow Conventional Commits (`feat:`, `fix:`, `copy:`…).
