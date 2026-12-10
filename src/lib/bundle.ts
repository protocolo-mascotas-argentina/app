import { getBlob, getCase } from './db';
import { fromB64url, imageMime, toB64 } from './bytes';
import { pack, unpack } from './codec';
import { acceptBlobs, applyIncoming } from './sync';
import { toWire, MM_AUTHOR } from './wire';
import { KIND, KIND_TAG, KIND_VERB, SEX, SIZE, SPECIES, STATUS } from './vocab';
import type { PetCase } from './types';
import { applyVotes, toVoteWire, type Vote } from './votes';
import { applyKnocks, notifyKnocks, toKnockWire, type Knock } from './knocks';
import { applyFollow } from './follow';
import { checkFile, newSessionId, signFile, type Session } from './provenance';
import { applyTombs, loadTombs, type Tomb } from './moderation';
import { applyBundles, bundlesFor, type Bundle as Receipts } from './receipts';
import { applyReunions, reunionsFor, type ReunionWire } from './reunions';
import { applyCarries, carriesFor, type CarryWire } from './carries';
import { applyAtts, attsFor, type Att } from './attest';

/**
 * A case (or several) as one file, for when the phones cannot connect: sent by WhatsApp, Nearby Share, AirDrop, email.
 * The file is an .html page so Android lets the app share it (its share sheet refuses unknown types),
 * and so whoever opens it without the app still sees the case. The signed data travels inside it,
 * checked on import like any case from a peer: signature for the case, digest for every photo.
 */
export interface Bundle {
  app: 'mm-mobile';
  t: 'cases';
  v: 1;
  c: unknown[]; // Wire[], with thumbnail and HD
  b: Uint8Array[]; // gallery photo bytes
  vt?: unknown[]; // VoteWire[]: community votes on pairs (older phones ignore them)
  kn?: unknown[]; // KnockWire[]: knocks to case owners and replies (older phones ignore them)
  f?: string[]; // case ids the sender asks the receiver to follow (follow.ts; older phones ignore it)
  xt?: Tomb[]; // moderation tombstones (moderation.ts); each checks itself, so they stay out of the packer's signature
  tb?: Receipts[]; // receipt bundles of the authors inside (receipts.ts); same: each receipt checks itself
  ru?: ReunionWire[]; // co-signed reunion records about the cases inside (reunions.ts); each checks itself
  cr?: CarryWire[]; // carry receipts about the cases inside (carries.ts); each checks itself
  ta?: Att[]; // site attestations of the authors inside (attest.ts); each checks itself
  pk?: string; // who packed it (provenance.ts); older phones ignore it
  ps?: Uint8Array; // packer's signature over fileBody (provenance.ts fileTuple)
}

/** What the packer signs: everything but the gallery bytes, which are checked against the signed gallery records. */
export const fileBody = (d: Partial<Bundle>): unknown[] => [d.c ?? [], d.vt ?? null, d.kn ?? null, d.f ?? null];

const MARK = 'mmcase';
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** hd: false leaves out HD photos (the receiver asked not to get them). */
export async function bundleBytes(cases: PetCase[], hd = true, votes: Vote[] = [], knocks: Knock[] = [], follow: string[] = []): Promise<Uint8Array> {
  const b: Uint8Array[] = [];
  for (const c of cases) {
    for (const i of c.gal ?? []) {
      for (const d of hd ? [i.d, i.hd] : [i.d]) {
        const x = await getBlob(d);
        if (x) b.push(x);
      }
    }
  }
  const data: Bundle = { app: 'mm-mobile', t: 'cases', v: 1, c: cases.map((c) => toWire(c, { photo: true, hd })), b };
  if (votes.length) data.vt = votes.map(toVoteWire);
  if (knocks.length) data.kn = knocks.map(toKnockWire);
  if (follow.length) data.f = follow;
  const tombs = Object.values(await loadTombs());
  if (tombs.length) data.xt = tombs;
  const tb = await bundlesFor(cases.map((c) => c.au));
  if (tb.length) data.tb = tb;
  const ru = await reunionsFor(cases.map((c) => c.id));
  if (ru.length) data.ru = ru;
  const cr = await carriesFor(cases.map((c) => c.id));
  if (cr.length) data.cr = cr;
  const ta = await attsFor(cases.map((c) => c.au));
  if (ta.length) data.ta = ta;
  Object.assign(data, await signFile(fileBody(data)));
  return pack(data);
}

/** A readable summary of the first cases, for someone who opens the file outside the app. */
function preview(c: PetCase): string {
  const img = c.photo && c.au !== MM_AUTHOR ? `<img src="data:${imageMime(c.photo)};base64,${toB64(c.photo)}" alt="">` : '';
  const where = [c.zone, c.city, c.state].filter(Boolean).join(', ');
  const facts = [SPECIES[c.sp], c.sex !== 'U' ? SEX[c.sex] : '', c.size ? SIZE[c.size] : '', c.breed ?? ''].filter(Boolean).join(' · ');
  return `<article>${img}<p class="k">${esc(KIND_TAG[c.kind])} · ${esc(STATUS[c.st])}</p>
<h2>${esc(c.name || SPECIES[c.sp])}</h2>
<p>${esc(KIND_VERB[c.kind])} el ${esc(c.date)}${where ? ` en ${esc(where)}` : ''}.</p>
<p>${esc(facts)}</p>${c.desc ? `<p>${esc(c.desc)}</p>` : ''}${c.contact ? `<p><b>Contacto:</b> ${esc(c.contact)}</p>` : ''}${
    c.url ? `<p><a href="${esc(c.url)}">${esc(c.url)}</a></p>` : ''
  }</article>`;
}

export async function makeBundleFile(cases: PetCase[], opts: { hd?: boolean; appUrl?: string; votes?: Vote[]; knocks?: Knock[]; follow?: boolean } = {}): Promise<File> {
  const appUrl = opts.appUrl ?? location.origin + location.pathname;
  const data = toB64(await bundleBytes(cases, opts.hd ?? true, opts.votes, opts.knocks, opts.follow ? cases.map((c) => c.id) : []));
  const one = cases.length === 1 ? cases[0] : null;
  const title = one ? `${KIND[one.kind]}: ${one.name || SPECIES[one.sp]}` : `${cases.length} casos`;
  const html = `<!DOCTYPE html>
<html lang="es-AR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)} · Misión Mascota</title>
<style>body{font:16px/1.45 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:1rem;color:#111827;background:#f9fafb}
article{background:#fff;border-radius:14px;padding:1rem;margin:0 0 1rem;border:1px solid #e5e7eb}
img{width:100%;border-radius:10px}.k{color:#c2410c;font-weight:700;margin:.5rem 0 0}h2{margin:.2rem 0}.help{color:#6b7280;font-size:.9rem}</style>
</head><body>
${cases.slice(0, 10).map(preview).join('\n')}${cases.length > 10 ? `<p class="help">Y ${cases.length - 10} casos más.</p>` : ''}
${opts.follow ? `<p class="help">Quien lo comparte te pide que ${one ? 'lo sigas' : 'los sigas'}: al abrirlo en la app vas a seguir${one ? 'lo' : 'los'} y te avisamos de cada comparación para revisar.</p>\n` : ''}<p class="help">Para guardar ${one ? 'este caso' : 'estos casos'} en la app Misión Mascota (${esc(appUrl)}): compartí este archivo con la app, o abrila y elegí Compartir → Abrir archivo.</p>
<script type="application/x-${MARK}" id="${MARK}">${data}</script>
</body></html>
`;
  const slug = one ? (one.name || SPECIES[one.sp]).normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'caso' : 'casos';
  return new File([html], `misionmascota-${slug}-${new Date().toISOString().slice(0, 10)}.html`, { type: 'text/html' });
}

/** The packed bundle inside a file: the .html page above, or the bare bytes. */
export function extractBundle(file: Uint8Array): Uint8Array | null {
  const head = new TextDecoder().decode(file.subarray(0, 64)).trimStart();
  if (!head.startsWith('<')) return file;
  const m = new RegExp(`id="${MARK}">([A-Za-z0-9+/=\\s]+)<`).exec(new TextDecoder().decode(file));
  if (!m) return null;
  try {
    return fromB64url(m[1].replace(/\s+/g, ''));
  } catch {
    return null;
  }
}

export interface BundleResult {
  added: number;
  updated: number;
  rejected: number;
  pics: number;
  votes: number;
  knocks: number; // new ones addressed to me
  followed: number; // cases the sender asked me to follow, now followed
  skipped: number; // from blocked keys or cases I undid
  ids: string[];
  session: Session; // save it to let the user undo this file (provenance.ts)
}

export const MAX_BUNDLE = 64 * 1024 * 1024;

/** Imports a received file. Throws with a message for the user if it is not a case file. */
export async function importBundle(file: Blob, myPk: string, opts: { hd?: boolean } = {}): Promise<BundleResult> {
  if (file.size > MAX_BUNDLE) throw new Error('El archivo es demasiado grande');
  const inner = extractBundle(new Uint8Array(await file.arrayBuffer()));
  let data: Partial<Bundle> | null = null;
  try {
    data = inner ? ((await unpack(inner)) as Partial<Bundle>) : null;
  } catch {
    data = null;
  }
  if (data?.app !== 'mm-mobile' || data.t !== 'cases' || !Array.isArray(data.c)) throw new Error('El archivo no es un caso de Misión Mascota');
  await applyTombs(data.xt); // before the cases, so what they remove is refused
  // A file signed by its packer names who sent it; an older or altered one stays anonymous.
  const packer = await checkFile(data.pk, data.ps, fileBody(data));
  const session: Session = { s: newSessionId(), t: Date.now(), p: packer === myPk ? null : packer, k: packer ? 'file' : 'anon', how: 'archivo', ids: [] };
  const r = await applyIncoming(data.c, myPk, { ...opts, via: { s: session.s, p: session.p, k: session.k } });
  session.ids = r.fresh;
  // Photos are kept only if a stored case's signed gallery record names their digest.
  const ids = new Set(data.c.map((w) => (Array.isArray(w) && Array.isArray(w[0]) ? w[0][1] : null)).filter((x): x is string => typeof x === 'string'));
  const asked: Uint8Array[] = [];
  for (const id of ids) {
    for (const i of (await getCase(id))?.gal ?? []) {
      asked.push(i.d);
      if (i.hd && opts.hd !== false) asked.push(i.hd);
    }
  }
  const pics = await acceptBlobs(data.b, asked);
  const votes = (await applyVotes(data.vt, myPk)).added;
  const k = await applyKnocks(data.kn, myPk);
  void notifyKnocks(k.fresh);
  const followed = await applyFollow(data.f, data.c);
  await applyBundles(data.tb, myPk); // after the cases: kept only for authors this phone now holds
  await applyReunions(data.ru);
  await applyCarries(data.cr);
  await applyAtts(data.ta, myPk);
  return { added: r.added, updated: r.updated, rejected: r.rejected, skipped: r.skipped, pics, votes, knocks: k.fresh.length, followed, ids: r.ids, session };
}

/** Shares the file through the system sheet where it can; otherwise downloads it. */
export async function shareFile(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return 'downloaded';
}
