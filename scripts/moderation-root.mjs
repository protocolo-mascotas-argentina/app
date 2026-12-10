#!/usr/bin/env node
// Root key for misionmascota.org moderation (docs/trust.md, phase 3). Run it on your own computer, never on the server.
//
//   node scripts/moderation-root.mjs gen <root-file.json>
//       Makes the root key pair. Keep the file offline (a USB stick, a password manager): whoever holds it can
//       certify moderators every phone obeys. Prints the public key for VITE_MODERATION_ROOT / src/lib/config.ts.
//
//   node scripts/moderation-root.mjs sign <root-file.json> <operational-public-key> [days=365]
//       Certifies the site's operational key (php artisan app:mobile-moderation-key --new) from now for that many days.
//       Prints the value for the site's MOBILE_APP_MODERATION_CERT.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { webcrypto as crypto } from 'node:crypto';

const PREFIX = 'mm-moderation/1'; // same text as src/lib/moderation.ts and App\Services\MobileApp\AppModerationKey
const b64url = (b) => Buffer.from(b).toString('base64url');
const [cmd, file, op, days = '365'] = process.argv.slice(2);

if (cmd === 'gen' && file) {
  if (existsSync(file)) throw new Error(`${file} ya existe: no lo piso.`);
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pub = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
  const pkcs8 = b64url(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  writeFileSync(file, JSON.stringify({ pub, pkcs8 }, null, 2) + '\n', { mode: 0o600 });
  console.log(`Clave raíz guardada en ${file}. Guardala fuera de línea.`);
  console.log(`Pública (VITE_MODERATION_ROOT): ${pub}`);
} else if (cmd === 'sign' && file && /^[A-Za-z0-9_-]{43}$/.test(op ?? '')) {
  const { pkcs8 } = JSON.parse(readFileSync(file, 'utf8'));
  const key = await crypto.subtle.importKey('pkcs8', Buffer.from(pkcs8, 'base64url'), { name: 'Ed25519' }, false, ['sign']);
  const from = Date.now() - 60_000; // a minute back, for clocks a little off
  const until = from + Number(days) * 86_400_000;
  const msg = [PREFIX, 'k', op, String(from), String(until)].join('\n');
  const sig = b64url(await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(msg)));
  console.log(`MOBILE_APP_MODERATION_CERT=${from}.${until}.${sig}`);
} else {
  console.log('Uso:\n  node scripts/moderation-root.mjs gen <archivo-raiz.json>\n  node scripts/moderation-root.mjs sign <archivo-raiz.json> <clave-operativa> [días]');
  process.exit(1);
}
