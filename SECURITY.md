# Security

## Reporting a problem

**Do not open a public issue for a security problem.** Report it privately instead:
https://github.com/protocolo-mascotas-argentina/app/security/advisories/new (Security → Report a vulnerability). Only project maintainers can see
it.

Please include what an attacker can do, the steps to reproduce it, and the version (Ajustes → Este teléfono).
Reports get a reply within 7 days. Once a fix is out, the advisory is published and you are credited unless you prefer
not to be.

## In scope

The app needs no server, so the attack surface is the app on the phone, the data that travels between phones and what
the app sends to misionmascota.org when the family publishes a case or turns on the knock relay:

- **Signatures** (`lib/identity.ts`, `lib/wire.ts`, `lib/gallery.ts`, `lib/votes.ts`): anything that lets someone
  change, close or impersonate a case, a gallery, a vote or a knock without the author's Ed25519 key.
- **Knocks** (`lib/knocks.ts`, `lib/box.ts`): anything that reveals a sealed box (X25519 + HKDF-SHA256 + AES-GCM) to
  anyone other than its recipient, or lets a reply come from someone other than the case author.
- **Publishing** (`lib/publish.ts`, `lib/linked.ts`, `lib/relay.ts`): anything that sends a case, an e-mail or a phone
  to the site without the family choosing it, lets someone close or renew a post without the case author's key, or
  leaks the site token kept in kv `pub:<caseId>` (it reads the post's status and asks for a new e-mail code).
- **Parsing** (`lib/codec.ts`, `lib/frames.ts`, `lib/sync.ts`, `lib/bundle.ts`, `lib/backup.ts`): input from a QR
  code, a WebRTC peer, a case file or a request link that crashes the app, corrupts stored data or runs script.
- **Privacy**: anything that leaks a private contact channel, the stored ~100 m location of someone else's case, or the
  backup file's keys.
- **Limits**: ways around the per-author, per-sender, hop and size caps that let one phone fill other phones' storage.

## Out of scope

- Creating many keys to get around per-key limits. Keys are free by design, and the caps only slow abuse down.
- Public contact channels: the user is warned that they travel to every phone and cannot be deleted.
- Social engineering by people who post a case or send a knock.
- Problems in misionmascota.org itself. Report those through the site.
