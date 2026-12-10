import { allCases, db, changed, getBlob, kvGet, kvSet, putBlobs } from './db';
import { MAX_PHOTO, MAX_HD } from './image';
import { pack, unpack } from './codec';
import { own } from './bytes';
import { exportIdentity, importIdentity, identity } from './identity';
import type { PetCase } from './types';
import { allVotes, type Vote } from './votes';
import { allKnocks, blockedInfo, blockedKeys, saveBlockedInfo, type BlockedInfo, type Knock } from './knocks';
import { boxKey, importBoxKey } from './box';
import { importChannels, loadChannels, saveChannels } from './contact';
import { loadTrack, mergeTrack, saveTrack } from './track';
import { loadContacts, mergeContacts, saveContacts } from './contacts';
import { importProvenance, loadCarriers, loadDropped, loadSessions } from './provenance';
import { loadMine, mergeMine } from './receipts';
import { applyReunions, loadDeclined, loadReunionWires } from './reunions';
import { applyCarries, loadCarryWires } from './carries';

/**
 * Whole phone in one file: cases with photos, settings and the signing key (so cases stay editable on a new phone),
 * plus the private side of contact: the box key that opens knocks, the knocks themselves, private channels and
 * blocked senders, a volunteer's private notes and statuses, my contacts (names, trust, notes), and where received
 * cases came from (sessions to undo, undone cases, carrier counts). Whoever holds the file can read all of it.
 */
export async function exportBackup(): Promise<Blob> {
  const cases = await allCases();
  const blobs: Uint8Array[] = [];
  for (const c of cases) {
    for (const i of c.gal ?? []) {
      for (const d of [i.d, i.hd]) {
        const b = await getBlob(d);
        if (b) blobs.push(b);
      }
    }
  }
  const data = { app: 'mm-mobile', v: 1, at: Date.now(), identity: await exportIdentity(), settings: await kvGet('settings', {}), cases, blobs, votes: await allVotes(),
    box: await boxKey(), channels: await loadChannels(), knocks: await allKnocks(), blocked: await blockedKeys(), blockedMeta: await blockedInfo(),
    track: await loadTrack(), contacts: await loadContacts(), sessions: await loadSessions(), dropped: await loadDropped(), carriers: await loadCarriers(), receipts: await loadMine(),
    reunions: Object.values(await loadReunionWires()), reunionNo: await loadDeclined(), carryReceipts: Object.values(await loadCarryWires()) };
  return new Blob([await pack(data)], { type: 'application/octet-stream' });
}

export async function importBackup(file: Blob): Promise<{ cases: number; identity: boolean }> {
  const data = await unpack(new Uint8Array(await file.arrayBuffer()));
  if (data?.app !== 'mm-mobile' || !Array.isArray(data.cases)) throw new Error('El archivo no es un respaldo de esta app');
  const d = await db();
  const me = await identity();
  const ownHere = (await d.getAllFromIndex('cases', 'mine', 1)).length;
  // Take the backup's key only if this phone has no cases of its own yet.
  let adopted = false;
  if (data.identity?.pk && data.identity.pk !== me.pk && ownHere === 0) {
    await importIdentity(data.identity);
    adopted = true;
  }
  const pk = adopted ? data.identity.pk : me.pk;
  const tx = d.transaction('cases', 'readwrite');
  let n = 0;
  for (const c of data.cases as PetCase[]) {
    if (!c?.id || typeof c.v !== 'number') continue;
    const e = await tx.store.get(c.id);
    if (e && e.v >= c.v) continue;
    const mine = c.au === pk ? 1 : 0;
    await tx.store.put({ ...c, mine, watch: c.mine && !mine ? 1 : c.watch ?? 0 });
    n++;
  }
  await tx.done;
  // Gallery photo bytes. Stored under their own digest, so a wrong file just never matches a case.
  if (Array.isArray(data.blobs)) {
    await putBlobs(data.blobs.filter((b: unknown): b is Uint8Array => b instanceof Uint8Array && b.length <= Math.max(MAX_PHOTO, MAX_HD)).map(own));
  }
  // Votes, mine and others'. The one with the newest time per pair and voter stays.
  let nv = 0;
  if (Array.isArray(data.votes)) {
    const vtx = d.transaction('votes', 'readwrite');
    for (const v of data.votes as Vote[]) {
      if (typeof v?.p !== 'string' || typeof v.au !== 'string' || typeof v.t !== 'number' || !(v.sig instanceof Uint8Array)) continue;
      const e = await vtx.store.get([v.p, v.au]);
      if (e && e.t >= v.t) continue;
      await vtx.store.put({ ...v, sig: own(v.sig), mine: v.au === pk ? 1 : 0 });
      nv++;
    }
    await vtx.done;
  }
  // The box key goes with the signing key: my cases carry it, so knocks on them only open with it.
  if (adopted) await importBoxKey(data.box);
  const ch = await loadChannels();
  if (!ch.pub.length && !ch.priv.length) await saveChannels(importChannels(data.channels));
  if (Array.isArray(data.blocked)) {
    const mine = await blockedKeys();
    const keys = [...new Set([...mine, ...data.blocked.filter((x: unknown) => typeof x === 'string')])].slice(-500);
    await kvSet('blocked', keys);
    const theirs: Record<string, BlockedInfo> = {};
    if (data.blockedMeta && typeof data.blockedMeta === 'object') {
      for (const [k, v] of Object.entries(data.blockedMeta as Record<string, BlockedInfo>)) {
        if (typeof v?.t === 'number') theirs[k] = { t: v.t, ...(typeof v.c === 'string' ? { c: v.c } : {}) };
      }
    }
    await saveBlockedInfo({ ...theirs, ...(await blockedInfo()) }, keys);
  }
  let nk = 0;
  if (Array.isArray(data.knocks)) {
    const ktx = d.transaction('knocks', 'readwrite');
    for (const k of data.knocks as Knock[]) {
      if (typeof k?.k !== 'string' || typeof k.c !== 'string' || !(k.box instanceof Uint8Array) || !(k.sig instanceof Uint8Array)) continue;
      if (await ktx.store.getKey(k.k)) continue;
      await ktx.store.put({ ...k, box: own(k.box), sig: own(k.sig), mine: k.au === pk ? 1 : 0 });
      nk++;
    }
    await ktx.done;
  }
  // My notes and statuses on followed cases: per case, the newer one stays. Read again at the next start.
  if (data.track) await saveTrack(mergeTrack(await loadTrack(), data.track));
  // My contacts: per key, the newer change stays.
  if (data.contacts) await saveContacts(mergeContacts(await loadContacts(), data.contacts));
  // Provenance: sessions to undo, cases I undid (so they stay out), and how much each peer brought.
  await importProvenance(data);
  // Receipts others signed about me: they name my key, so they only help if the backup's key is mine now.
  if (data.receipts) await kvSet('receipts', await mergeMine(await loadMine(), data.receipts, pk));
  await applyReunions(data.reunions); // checked again, after the cases they name
  await applyCarries(data.carryReceipts); // same
  if (Array.isArray(data.reunionNo)) await kvSet('reunionNo', [...new Set([...(await loadDeclined()), ...data.reunionNo.filter((x: unknown) => typeof x === 'string')])].slice(-1000));
  if (n || nv || nk || data.contacts) changed();
  return { cases: n, identity: adopted };
}
