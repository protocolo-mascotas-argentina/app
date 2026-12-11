<script lang="ts">
  import { countSync } from '../lib/stats';
  import { onDestroy, onMount } from 'svelte';
  import { importBundle, makeBundleFile, shareFile } from '../lib/bundle';
  import { route, go } from '../lib/router.svelte';
  import QrShow from '../components/QrShow.svelte';
  import QrRead from '../components/QrRead.svelte';
  import { app, toast } from '../lib/app.svelte';
  import { pack, unpack } from '../lib/codec';
  import { toFrames } from '../lib/frames';
  import { Inbox, Peer, rtcAvailable, sendAll } from '../lib/rtc';
  import { iceServers, interestOf } from '../lib/settings';
  import { acceptBlobs, applyIncoming, blobBatches, dataMsg, delta, fitFile, carriesForPeer, hello, knocksFor, packBatches, readRequest, request, requestLink, reunionsForPeer, votesFor, wantList, REQUEST_PARAM, type Hello, type Msg, type Request } from '../lib/sync';
  import { runMatching } from '../lib/matcher';
  import { applyVotes, type Vote } from '../lib/votes';
  import { applyKnocks, notifyKnocks, type Knock } from '../lib/knocks';
  import { applyFollow } from '../lib/follow';
  import { checkProof, makeProof, markMet, newNonce, newSessionId, saveSession, viaOf, type Session } from '../lib/provenance';
  import NameAsk from '../components/NameAsk.svelte';
  import { applyTombs, tombDelta } from '../lib/moderation';
  import { acceptReceipt, applyBundles, makeReceipt } from '../lib/receipts';
  import { applyReunions, QR_REUNIONS } from '../lib/reunions';
  import { applyAtts, attsFor } from '../lib/attest';
  import { acceptOffer, applyCarries, makeOffer, QR_CARRIES, QR_OFFERS, type CarryWire } from '../lib/carries';
  import SyncSummary from '../components/SyncSummary.svelte';
  import type { Data } from '../lib/sync';

  type Step =
    | 'start' | 'preparing'
    | 'a-hello' | 'a-scan-reply' | 'a-data' | 'a-scan-data'
    | 'b-scan' | 'b-reply' | 'b-scan-data' | 'b-data'
    | 'connecting' | 'transfer' | 'done'
    | 'p-answer';

  let step = $state<Step>('start');
  let frames = $state<string[]>([]);
  let note = $state('');
  let progress = $state(0);
  let result = $state({ got: 0, upd: 0, sent: 0, bad: 0, skipped: 0, fresh: 0, pics: 0, votes: 0, knocks: 0, followed: 0, via: '' });

  let peer: Peer | null = null;
  let peerHello: Hello | null = null;
  let session = 0; // a newer session cancels whatever the old one was waiting for

  // Provenance (lib/provenance.ts): my nonce for this exchange, my proof for the peer (A only: B's goes in its reply),
  // and the record of what arrived first through it.
  let myNonce: Uint8Array | null = null;
  let myProof: Uint8Array | undefined;
  let rec: Session = blankRec();
  let received = $state<Session[]>([]); // shown in the summary when done
  let metPk = $state(''); // the peer that proved its key: offer to name it when done
  let receiptSent = false; // my meeting receipt for the peer goes once, in the first message after its key proved itself
  let carried: CarryWire[] = []; // carry receipts I completed in this sync, sent back to the giver (carries.ts)

  /** My receipt for the peer, the first time it is asked for after the peer proved its key (receipts.ts). */
  async function receiptOnce() {
    if (rec.k !== 'peer' || !rec.p || receiptSent) return undefined;
    receiptSent = true;
    return makeReceipt(rec.p);
  }
  /** The peer's receipt for me: kept only from the key that proved itself in this sync. */
  async function takeReceipt(mr: unknown) {
    if (mr && rec.k === 'peer' && rec.p) await acceptReceipt(mr, rec.p, app.pk);
  }
  function blankRec(): Session {
    return { s: newSessionId(), t: Date.now(), p: null, k: 'anon', how: '', ids: [] };
  }

  const QR_BUDGET = 48 * 1024; // keeps the animated code under ~20 s
  const QR_VOTES = 40; // ~170 B each; the rest wait for a direct connection or the next sync
  const QR_KNOCKS = 8; // up to ~1.3 KB each
  const QR_TOMBS = 10; // ~450 B each; the rest wait for a direct connection, a file or the site
  const QR_ATT = 420; // bytes per site attestation in a QR exchange (at most 2)

  /** What goes in the QR data code: votes first (small), then as many cases as still fit. */
  async function qrData() {
    const send = { photos: app.settings.qrPhotos, hd: false }; // HD photos are too big for QR
    const votes = await votesFor(peerHello!, QR_VOTES);
    const knocks = await knocksFor(peerHello!, QR_KNOCKS);
    const kbytes = knocks.reduce((n, x) => n + 180 + x.box.length, 0);
    const tombs = await tombDelta(peerHello!.xb, QR_TOMBS);
    const ru = await reunionsForPeer(peerHello!, QR_REUNIONS);
    const cr = await carriesForPeer(peerHello!, QR_CARRIES);
    const offers = peerHello!.cb ? 100 * QR_OFFERS : 0;
    const cases = await delta(peerHello!, { ...send, maxBytes: QR_BUDGET - 170 * votes.length - kbytes - 450 * tombs.length - 330 * ru.length - 280 * cr.length - offers - 2 * QR_ATT });
    const ta = (await attsFor(cases.map((c) => c.au))).slice(0, 2); // ~420 B each
    const co = peerHello!.cb ? await makeOffer(cases, peerHello!.pk, Date.now(), QR_OFFERS) : null;
    result.sent = cases.length;
    result.via = 'QR';
    await show(dataMsg(cases, send, votes, knocks, { ps: myProof, tombs, mr: await receiptOnce(), ru, ta, co, cr }));
  }
  const interest = () => interestOf(app.settings);

  function reset() {
    session++;
    peer?.close();
    peer = null;
    peerHello = null;
    frames = [];
    note = '';
    result = { got: 0, upd: 0, sent: 0, bad: 0, skipped: 0, fresh: 0, pics: 0, votes: 0, knocks: 0, followed: 0, via: '' };
    myNonce = null;
    myProof = undefined;
    rec = blankRec();
    received = [];
    metPk = '';
    receiptSent = false;
    carried = [];
    step = 'start';
  }
  onDestroy(() => {
    session++;
    peer?.close();
  });

  async function show(msg: Msg) {
    frames = toFrames(await pack(msg));
  }

  // ── A: shows first ──────────────────────────────────────────
  async function startA() {
    reset();
    const s = session;
    step = 'preparing';
    let offer = null;
    if (rtcAvailable()) {
      peer = new Peer(iceServers(app.settings));
      offer = await peer.offer().catch(() => null);
    }
    if (s !== session) return;
    myNonce = newNonce();
    await show(await hello('h', interest(), offer, { hd: app.settings.hdPhotos, n: myNonce }));
    step = 'a-hello';
  }

  async function onReplyA(msg: Msg) {
    if (msg.t !== 'r') return wrongCode(msg);
    peerHello = msg;
    await provePeer(msg.ps);
    if (msg.n instanceof Uint8Array) myProof = await makeProof(msg.n, msg.pk);
    const s = session;
    if (peer && msg.r) {
      step = 'connecting';
      try {
        await peer.accept(msg.r);
        const ch = await peer.open(8000);
        if (s !== session) return;
        if (ch) return transfer(ch);
      } catch {
        /* fall back to QR */
      }
    }
    if (s === session) await fallbackA();
  }

  async function fallbackA() {
    step = 'preparing';
    await qrData();
    note = 'No hubo conexión directa: seguimos con códigos.';
    step = 'a-data';
  }

  // ── B: scans first ──────────────────────────────────────────
  async function onFirstScanB(msg: Msg) {
    if (msg.t === 'd') return receiveOnly(msg);
    if (msg.t !== 'h') return wrongCode(msg);
    peerHello = msg;
    const s = session;
    step = 'preparing';
    let answer = null;
    if (rtcAvailable() && msg.r) {
      peer = new Peer(iceServers(app.settings));
      answer = await peer.answer(msg.r).catch(() => null);
    }
    if (s !== session) return;
    myNonce = newNonce();
    const ps = msg.n instanceof Uint8Array ? await makeProof(msg.n, msg.pk) : undefined;
    await show(await hello('r', interest(), answer, { hd: app.settings.hdPhotos, n: myNonce, ps }));
    step = 'b-reply';
    if (peer && answer) {
      const ch = await peer.open(14000);
      if (s !== session || step !== 'b-reply') return;
      if (ch) return transfer(ch);
    }
    if (s === session && step === 'b-reply') toScanDataB();
  }

  function toScanDataB() {
    peer?.close(); // so A stops waiting for a connection and falls back too
    peer = null;
    note = 'No hubo conexión directa: seguimos con códigos.';
    step = 'b-scan-data';
  }

  async function onDataB(msg: Msg) {
    if (msg.t !== 'd') return wrongCode(msg);
    await receive(msg);
    step = 'preparing';
    await qrData();
    step = 'b-data';
  }

  async function onDataA(msg: Msg) {
    if (msg.t !== 'd') return wrongCode(msg);
    await receive(msg);
    await finish();
  }

  // ── both ────────────────────────────────────────────────────
  async function transfer(ch: RTCDataChannel) {
    step = 'transfer';
    result.via = 'conexión directa';
    try {
      const inbox = new Inbox(ch); // listen before sending so nothing is missed
      const send = { photos: true, hd: !peerHello!.nh };
      const cases = await delta(peerHello!, send);
      result.sent = cases.length;
      const votes = await votesFor(peerHello!);
      const knocks = await knocksFor(peerHello!);
      const tombs = await tombDelta(peerHello!.xb);
      const ru = await reunionsForPeer(peerHello!);
      const cr = await carriesForPeer(peerHello!);
      const carryTo = peerHello!.cb ? peerHello!.pk : undefined;
      await sendAll(ch, await packBatches(cases, send, undefined, votes, knocks, { ps: myProof, tombs, mr: await receiptOnce(), ru, cr, carryTo }), (sent, total) => (progress = total ? sent / total : 1));
      for (const raw of await inbox.next()) {
        const msg = (await unpack(raw)) as Msg;
        if (msg.t === 'd') await receive(msg);
      }
      if (peerHello!.g) await photoRound(ch, inbox);
      // let the last bytes leave before closing
      for (let i = 0; i < 50 && ch.bufferedAmount > 0; i++) await new Promise((r) => setTimeout(r, 100));
      await finish();
    } catch {
      toast('Se cortó la conexión. Probá de nuevo o desactivá el Wi-Fi para usar solo códigos.', 6000);
      reset();
    }
  }

  /**
   * Second round, only with phones that understand it: each side asks for the gallery photos it lacks
   * (now that both hold each other's gallery records), then sends what the other asked for.
   * A failure here keeps the cases already received.
   */
  async function photoRound(ch: RTCDataChannel, inbox: Inbox) {
    note = 'Pasando fotos…';
    progress = 0;
    try {
      const want = await wantList(app.settings.hdPhotos);
      const mr = await receiptOnce(); // B's receipt for A goes here: B's batches left before A's proof arrived
      await sendAll(ch, [await pack({ t: 'w', v: 1, d: want, ...(mr ? { mr } : {}), ...(carried.length ? { cr: carried } : {}) } satisfies Msg)]);
      let theirs: unknown = [];
      for (const raw of await inbox.next()) {
        const msg = (await unpack(raw)) as Msg;
        if (msg.t === 'w') {
          theirs = msg.d;
          await takeReceipt(msg.mr);
          await applyCarries(msg.cr);
        }
      }
      await sendAll(ch, await blobBatches(theirs), (sent, total) => (progress = total ? sent / total : 1));
      for (const raw of await inbox.next(30000)) {
        const msg = (await unpack(raw)) as Msg;
        if (msg.t === 'b') result.pics += await acceptBlobs(msg.b, want);
      }
    } catch {
      /* peer left early: cases are already saved */
    } finally {
      note = '';
    }
  }

  /** The peer's proof over my nonce: when it checks, what arrives from now on is credited to its key. */
  async function provePeer(ps: unknown) {
    if (rec.k === 'peer' || !peerHello) return;
    if (await checkProof(ps, myNonce, peerHello.pk, app.pk)) {
      rec.p = peerHello.pk;
      rec.k = 'peer';
      metPk = peerHello.pk;
      await markMet(peerHello.pk);
    }
  }

  async function receive(msg: Data) {
    await provePeer(msg.ps); // before the cases, so they get the proven key
    await applyTombs(msg.xt); // before the cases too, so what they remove is refused
    await takeReceipt(msg.mr);
    const wires = Array.isArray(msg.c) ? msg.c : [];
    const r = await applyIncoming(wires, app.pk, { hd: app.settings.hdPhotos, via: viaOf(rec) });
    rec.ids.push(...r.fresh);
    // The giver's half of the carry receipts: signed back only for cases new to me, from the key that proved itself.
    if (msg.co && rec.k === 'peer' && rec.p) carried.push(...(await acceptOffer(msg.co, r.fresh, rec.p)));
    result.got += r.added;
    result.upd += r.updated;
    result.bad += r.rejected;
    result.skipped += r.skipped;
    result.votes += (await applyVotes(msg.vt, app.pk)).added; // after the cases: a vote needs both of its cases
    const k = await applyKnocks(msg.kn, app.pk); // same: a knock needs its case
    result.knocks += k.fresh.length;
    void notifyKnocks(k.fresh);
    result.followed += await applyFollow(msg.f, wires);
    await applyBundles(msg.tb, app.pk); // after the cases: kept only for authors this phone now holds
    await applyReunions(msg.ru); // after the cases too: kept only for cases this phone holds
    await applyAtts(msg.ta, app.pk); // same: kept only for authors this phone holds
    await applyCarries(msg.cr); // same: kept only for cases this phone holds
  }

  async function receiveOnly(msg: Data) {
    result.via = 'QR';
    await receive(msg);
    await finish();
  }

  async function finish() {
    peer?.close();
    peer = null;
    void countSync(result.via, result.sent, rec.k === 'peer' ? rec.p : null);
    if (rec.ids.length) {
      rec.how = result.via;
      rec.t = Date.now();
      await saveSession(rec);
      received = [rec, ...received];
    }
    step = 'done';
    result.fresh = (await runMatching()).length;
  }

  // ── files (WhatsApp, Nearby Share, AirDrop, mail) ────────────
  async function importFiles(files: Blob[]) {
    reset();
    step = 'preparing';
    result.via = 'archivo';
    let failed = '';
    for (const f of files) {
      try {
        const r = await importBundle(f, app.pk, { hd: app.settings.hdPhotos });
        result.got += r.added;
        result.upd += r.updated;
        result.bad += r.rejected;
        result.pics += r.pics;
        result.votes += r.votes;
        result.knocks += r.knocks;
        result.followed += r.followed;
        result.skipped += r.skipped;
        if (r.session.ids.length) {
          await saveSession(r.session);
          received = [...received, r.session];
        }
      } catch (e) {
        failed = (e as Error).message;
      }
    }
    if (failed && !result.got && !result.upd && !result.pics && !result.votes && !result.knocks) {
      toast(failed, 5000);
      return reset();
    }
    await finish();
  }

  async function pickFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (files.length) await importFiles(files);
  }

  // ── requests (pedido): the phones are apart, so the "what I have" goes as a link ──
  let asking = $state(false);
  async function askByLink() {
    asking = true;
    try {
      const url = await requestLink(await request(interest(), { hd: app.settings.hdPhotos }));
      const text = 'Pasame los casos de Misión Mascota que me faltan: abrí este link y mandame el archivo que arma la app.';
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Pedido de casos', text, url });
          toast('Cuando te manden el archivo, abrilo acá con «Abrir archivo».', 6000);
          return;
        } catch (e) {
          if ((e as Error).name === 'AbortError') return;
        }
      }
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast('Link copiado. Pegalo en WhatsApp o en un mail.', 5000);
    } catch {
      toast('No se pudo armar el pedido');
    } finally {
      asking = false;
    }
  }

  let asked = $state<{ req: Request; cases: number; fit: number } | null>(null);
  let askedCases: Parameters<typeof makeBundleFile>[0] = [];
  let askedVotes: Vote[] = [];
  let askedKnocks: Knock[] = [];

  async function openRequest(param: string) {
    reset();
    step = 'preparing';
    const req = await readRequest(param);
    if (!req) {
      toast('El link de pedido está incompleto o dañado.', 5000);
      return reset();
    }
    if (req.pk === app.pk) {
      toast('Es tu propio pedido: mandáselo a otra persona para que te devuelva sus casos.', 6000);
      return reset();
    }
    const hd = !req.nh;
    const all = await delta(req, { photos: true, hd });
    askedCases = fitFile(all, hd);
    // Votes need both cases on the requester's phone: send those on pairs it holds or gets in this file.
    askedVotes = await votesFor(req, 2000);
    askedKnocks = await knocksFor(req, 500);
    asked = { req, cases: all.length, fit: askedCases.length };
    step = 'p-answer';
  }

  async function answerRequest() {
    if (!asked) return;
    packing = true;
    try {
      const how = await shareFile(await makeBundleFile(askedCases, { hd: !asked.req.nh, votes: askedVotes, knocks: askedKnocks }));
      if (how === 'cancelled') return;
      if (how === 'downloaded') toast('Archivo descargado. Mandalo por WhatsApp, mail o Bluetooth.', 5000);
      reset();
    } catch {
      toast('No se pudo armar el archivo');
    } finally {
      packing = false;
    }
  }

  // Opened from a request link (also when this screen was already open).
  $effect(() => {
    const param = route.query.get(REQUEST_PARAM);
    if (!param) return;
    go('sync'); // drop it from the address: a reload or back must not open it again
    void openRequest(param);
  });

  let packing = $state(false);
  async function sendMineAsFile() {
    const mine = app.cases.filter((c) => c.mine && c.st === 'A');
    if (!mine.length) return toast('No tenés casos activos propios para enviar.');
    packing = true;
    try {
      const how = await shareFile(await makeBundleFile(mine.map((c) => $state.snapshot(c) as typeof c)));
      if (how === 'downloaded') toast('Archivo descargado. Mandalo por WhatsApp, mail o Bluetooth.', 5000);
    } catch {
      toast('No se pudo armar el archivo');
    } finally {
      packing = false;
    }
  }

  // Opened from the system share sheet: the service worker left the files in its inbox.
  onMount(async () => {
    if (!route.query.has('compartido') || typeof caches === 'undefined') return;
    go('sync'); // a reload must not import twice
    const cache = await caches.open('share-inbox');
    const keys = await cache.keys();
    const files: Blob[] = [];
    for (const k of keys) {
      const res = await cache.match(k);
      if (res) files.push(await res.blob());
      await cache.delete(k);
    }
    if (files.length) await importFiles(files);
    else toast('No llegó ningún archivo.');
  });

  function wrongCode(msg: Msg) {
    const what = msg.t === 'h' ? 'el código inicial' : msg.t === 'r' ? 'una respuesta' : 'casos';
    toast(`Ese código es ${what}: no corresponde a este paso.`);
  }
</script>

<header class="bar">
  {#if step !== 'start'}<button class="icon" onclick={reset} aria-label="Cancelar">×</button>{/if}
  <h1>Compartir casos</h1>
</header>

{#if step === 'start'}
  <p class="lead">Juntá dos teléfonos. Uno muestra su código y el otro lo escanea. Cada uno recibe los casos que le faltan, sin usar internet.</p>
  <div class="choices">
    <button class="choice" onclick={startA}>
      <strong>Mostrar mi código</strong>
      <span>El otro teléfono me escanea primero</span>
    </button>
    <button class="choice" onclick={() => { reset(); step = 'b-scan'; }}>
      <strong>Escanear</strong>
      <span>Leo el código del otro teléfono, o un caso que me comparten</span>
    </button>
  </div>
  <h2 class="sub">Sin estar juntos</h2>
  <div class="choices">
    <label class="choice">
      <strong>Abrir archivo</strong>
      <span>Un caso que te mandaron por WhatsApp, mail o Bluetooth</span>
      <input type="file" accept=".html,.htm,.mmcase,text/html" multiple onchange={pickFile} />
    </label>
    <button class="choice" onclick={sendMineAsFile} disabled={packing}>
      <strong>{packing ? 'Armando…' : 'Enviar mis casos como archivo'}</strong>
      <span>Tus casos activos, con todas las fotos, en un archivo para mandar</span>
    </button>
    <button class="choice" onclick={askByLink} disabled={asking}>
      <strong>{asking ? 'Armando…' : 'Pedir los casos que me faltan'}</strong>
      <span>Mandás un link; quien lo abre te devuelve un archivo solo con lo que no tenés</span>
    </button>
  </div>
  <details class="tips">
    <summary>Para que sea más rápido</summary>
    <ul>
      <li>Si los dos están en el mismo Wi-Fi, o uno se conecta al punto de acceso del otro, los casos y las fotos pasan en segundos.</li>
      <li>Sin conexión entre ellos, pasan por códigos animados: tarda un poco más, pero siempre funciona.</li>
      <li>Subí el brillo de la pantalla que muestra el código.</li>
    </ul>
  </details>
{:else if step === 'p-answer' && asked}
  <p class="lead">Te piden los casos que les faltan{asked.req.i ? ' en su zona' : ''}.</p>
  {#if asked.cases}
    <p>Tenés <b>{asked.cases}</b> caso{asked.cases === 1 ? '' : 's'} que no tiene{asked.req.nh ? ' (sin fotos HD, como pidió)' : ''}.</p>
    {#if asked.fit < asked.cases}
      <p class="help">Van los {asked.fit} más recientes, para que el archivo no sea enorme. Cuando lo abra, que te mande otro pedido y le llega el resto.</p>
    {/if}
    <button class="btn primary wide" onclick={answerRequest} disabled={packing}>{packing ? 'Armando…' : 'Enviar archivo'}</button>
  {:else}
    <p>Ya tiene todos tus casos de su zona. No hace falta mandar nada.</p>
    <button class="btn wide" onclick={reset}>Volver</button>
  {/if}
{:else if step === 'preparing'}
  <p class="center">Preparando…</p>
{:else if step === 'a-hello'}
  <p class="lead"><b>1/3</b> Que el otro teléfono toque <em>Escanear</em> y lea este código.</p>
  <QrShow {frames} fps={app.settings.fps} />
  <button class="btn primary wide" onclick={() => (step = 'a-scan-reply')}>Ya lo leyó: escanear su respuesta</button>
{:else if step === 'a-scan-reply'}
  <p class="lead"><b>2/3</b> Escaneá el código que muestra ahora el otro teléfono.</p>
  <QrRead onmessage={onReplyA} />
{:else if step === 'b-scan'}
  <QrRead onmessage={onFirstScanB} />
{:else if step === 'b-reply'}
  <p class="lead"><b>2/3</b> Que el otro teléfono escanee este código.</p>
  <QrShow {frames} fps={app.settings.fps} />
  <p class="help center">Esperando la conexión…</p>
  <button class="btn wide" onclick={toScanDataB}>No se conectan: seguir con códigos</button>
{:else if step === 'connecting'}
  <p class="center">Conectando directo con el otro teléfono…</p>
{:else if step === 'transfer'}
  <p class="center">Conectados. {note || 'Pasando casos y fotos…'}</p>
  <div class="bar-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progress * 100)}>
    <div style:width="{progress * 100}%"></div>
  </div>
{:else if step === 'a-data'}
  {#if note}<p class="help">{note}</p>{/if}
  <p class="lead"><b>3/3</b> Que el otro teléfono escanee estos {result.sent} casos.</p>
  <QrShow {frames} fps={app.settings.fps} />
  <button class="btn primary wide" onclick={() => (step = 'a-scan-data')}>Ya terminó: escanear sus casos</button>
{:else if step === 'a-scan-data'}
  <p class="lead">Último paso: escaneá los casos del otro teléfono.</p>
  <QrRead onmessage={onDataA} />
{:else if step === 'b-scan-data'}
  {#if note}<p class="help">{note}</p>{/if}
  <p class="lead"><b>3/3</b> Escaneá los casos que muestra el otro teléfono.</p>
  <QrRead onmessage={onDataB} />
{:else if step === 'b-data'}
  <p class="lead">Ahora que el otro teléfono escanee tus {result.sent} casos.</p>
  <QrShow {frames} fps={app.settings.fps} />
  <button class="btn primary wide" onclick={finish}>Listo</button>
{:else if step === 'done'}
  <div class="done">
    <h2>¡Listo!</h2>
    <p>Recibiste <b>{result.got}</b> caso{result.got === 1 ? '' : 's'} nuevo{result.got === 1 ? '' : 's'}{result.upd ? ` y ${result.upd} actualizado${result.upd === 1 ? '' : 's'}` : ''}.</p>
    {#if result.sent}<p>Enviaste {result.sent}.</p>{/if}
    {#if result.pics}<p>Recibiste {result.pics} foto{result.pics === 1 ? '' : 's'} adicional{result.pics === 1 ? '' : 'es'}.</p>{/if}
    {#if result.votes}<p>Recibiste {result.votes} voto{result.votes === 1 ? '' : 's'} sobre comparaciones para revisar.</p>{/if}
    {#if result.knocks}<p><strong>Te llegó {result.knocks === 1 ? 'un aviso' : `${result.knocks} avisos`}</strong> sobre tus casos: miralos en cada caso.</p>{/if}
    {#if result.followed}<p>Ahora seguís {result.followed === 1 ? 'el caso que te compartieron' : `${result.followed} casos que te compartieron`}: te avisamos de cada comparación para revisar. {result.followed === 1 ? 'Está' : 'Están'} en Inicio.</p>{/if}
    {#if result.bad}<p class="help">{result.bad} descartado{result.bad === 1 ? '' : 's'} por datos inválidos o firma incorrecta.</p>{/if}
    {#if result.skipped}<p class="help">{result.skipped} omitido{result.skipped === 1 ? '' : 's'}: {result.skipped === 1 ? 'era' : 'eran'} de personas que bloqueaste o casos que deshiciste.</p>{/if}
    {#if result.fresh}<p class="hit">{result.fresh} {result.fresh === 1 ? 'comparación nueva' : 'comparaciones nuevas'} para revisar con tus casos.</p>{/if}
    <p class="help">Vía {result.via}.</p>
    <div class="row">
      <a class="btn primary" href="#/">Ver casos</a>
      <button class="btn" onclick={reset}>Otro teléfono</button>
    </div>
  </div>
  {#if metPk}<NameAsk pk={metPk} />{/if}
  {#each received as x (x.s)}
    <SyncSummary session={x} />
  {/each}
{/if}

<style>
  .lead {
    margin: 0.2rem 0 1rem;
  }
  .lead b {
    color: var(--accent);
    margin-right: 0.3rem;
  }
  .choices {
    display: grid;
    gap: 0.75rem;
  }
  .choice {
    display: grid;
    gap: 0.25rem;
    text-align: left;
    padding: 1.1rem;
    border-radius: 16px;
    border: 1px solid var(--line);
    background: var(--card);
    color: inherit;
    font: inherit;
  }
  .choice strong {
    font-size: 1.1rem;
  }
  label.choice {
    position: relative;
    cursor: pointer;
  }
  label.choice input {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  .sub {
    font-size: 1rem;
    margin: 1.4rem 0 0.6rem;
  }
  .choice span {
    color: var(--muted);
    font-size: 0.9rem;
  }
  .tips {
    margin-top: 1.2rem;
    color: var(--muted);
  }
  .tips li {
    margin: 0.35rem 0;
  }
  .center {
    text-align: center;
  }
  :global(.qr) + .btn,
  :global(.reader) + .btn {
    margin-top: 1rem;
  }
  .wide {
    margin-top: 1rem;
  }
  .done {
    text-align: center;
  }
  .bar-progress {
    height: 8px;
    border-radius: 4px;
    background: var(--line);
    overflow: hidden;
  }
  .bar-progress div {
    height: 100%;
    background: var(--brand);
    transition: width 0.15s;
  }
  .done .row {
    justify-content: center;
  }
  .hit {
    font-weight: 700;
    color: var(--accent);
  }
</style>
