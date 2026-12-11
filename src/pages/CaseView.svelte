<script lang="ts">
  import { countClosed } from '../lib/stats';
  import { siteLink } from '../lib/sitelink';
  import { fichaId } from '../lib/linked';
  import CaseCard from '../components/CaseCard.svelte';
  import Swipe from '../components/Swipe.svelte';
  import ViewToggle from '../components/ViewToggle.svelte';
  import Photo from '../components/Photo.svelte';
  import SexIcon from '../components/SexIcon.svelte';
  import Bytes from '../components/Bytes.svelte';
  import VoteBar from '../components/VoteBar.svelte';
  import Knocks from '../components/Knocks.svelte';
  import PublishToSite from '../components/PublishToSite.svelte';
  import HeartbeatAsk from '../components/HeartbeatAsk.svelte';
  import AdoptAsk from '../components/AdoptAsk.svelte';
  import ReunionAsk from '../components/ReunionAsk.svelte';
  import { canPair, confirmed, startReunion } from '../lib/reunions';
  import LinkChips from '../components/LinkChips.svelte';
  import LinkEditor from '../components/LinkEditor.svelte';
  import { sameLinkCases } from '../lib/links';
  import { keepLabel } from '../lib/foster';
  import CloseConfirm from '../components/CloseConfirm.svelte';
  import { asksAbout, beat } from '../lib/heartbeat';
  import { canPublish, closeOnSite, siteConfig } from '../lib/publish';
  import { getSentSighting, refreshSighting, resendSighting, type SentSighting } from '../lib/sightings';
  import { loadStaff } from '../lib/staff';
  import { CHANNEL_TYPES, format, href, parse } from '../lib/contact';
  import { loadShots, type Shot } from '../lib/gallery';
  import QrShow from '../components/QrShow.svelte';
  import MapBox from '../components/MapBox.svelte';
  import { blur, BLUR_M, today } from '../lib/geo';
  import { app, caseById, discardedOf, isChecked, offerVolunteer, setDiscarded, setLinks, setTrack, toast, toggleChecked, trackOf } from '../lib/app.svelte';
  import { MAX_WATCH, setWatch } from '../lib/follow';
  import { NOTE_MAX, TRACK_ORDER, TRACK_STATUS } from '../lib/track';
  import { seekers } from '../lib/roles';
  import { db, deleteCase, putCase, changed } from '../lib/db';
  import { candidates, comparable, type Scored } from '../lib/match';
  import { matchOnline, saveMM, type OnlineMatch } from '../lib/mm';
  import { toMeidam } from '../lib/meidam';
  import { pack } from '../lib/codec';
  import { toFrames } from '../lib/frames';
  import { dataMsg } from '../lib/sync';
  import PersonChip from '../components/PersonChip.svelte';
  import ReportCase from '../components/ReportCase.svelte';
  import { LEVEL_LABEL, levelOf, nameOf } from '../lib/contacts';
  import { makeBundleFile, shareFile } from '../lib/bundle';
  import { signCase, MM_AUTHOR } from '../lib/wire';
  import { back, go, route } from '../lib/router.svelte';
  import type { PetCase } from '../lib/types';
  import { reachOf, sitePetId } from '../lib/carries';
  import { growth } from '../lib/reach';
  import { COAT, COLLAR_BY_HEX, COLOR_BY_HEX, EYE_BY_HEX, KIND, KIND_TAG, KIND_VERB, PATTERN, SEX, SIZE, SPECIES, STATUS, TAIL, YNU_LABEL, agoText, longDate, reasonEs, yearsOld } from '../lib/vocab';

  let { id }: { id: string } = $props();

  const c = $derived(caseById(id));
  const all = $derived(c ? candidates(c, app.cases, app.settings.minScore, undefined, app.votes) : []);
  const discarded = $derived(discardedOf(id));
  const found = $derived(all.filter((m) => !discarded.has(m.b.id)));
  const hidden = $derived(all.filter((m) => discarded.has(m.b.id)));
  const grid = $derived(app.settings.view === 'grid');
  let showHidden = $state(false);
  let reporting = $state(false);
  let shareFrames = $state<string[] | null>(null);
  let online = $state<OnlineMatch[] | null>(null);
  let searching = $state(false);
  let confirmDelete = $state(false);
  let confirmClose = $state<'R' | 'I' | null>(null);
  let zoom = $state<number | null>(null); // 0 = main photo, 1.. = gallery
  // Same kind, same post elsewhere: likely the same animal posted twice (links.ts).
  const dupes = $derived(c ? sameLinkCases(c, app.cases) : []);
  // My case: links are added and removed right here, each change a new signed version.
  let editLinks = $state(false);
  // Saves run one after another, each on the newest version (the list reloads after a save), so two quick taps never
  // sign two different cases with the same version.
  let saving: Promise<unknown> = Promise.resolve();
  let lastSaved: PetCase | null = null;
  function saveLinks(list: string[]) {
    saving = saving.then(async () => {
      if (!c) return;
      const cur = lastSaved?.id === c.id && lastSaved.v >= c.v ? lastSaved : c;
      try {
        lastSaved = await setLinks(cur, list);
        toast('Links guardados. Viajan con el caso cuando lo compartas.');
      } catch {
        toast('No se pudieron guardar los links. Probá de nuevo.');
      }
    });
  }
  let shots = $state<Shot[]>([]);

  // Gallery bytes come from the blobs store; reload when the case changes (new version or photos received).
  $effect(() => {
    const cur = c;
    let live = true;
    if (!cur?.gal?.length) shots = [];
    else void loadShots(cur).then((s) => live && (shots = s));
    return () => (live = false);
  });
  const missing = $derived(shots.filter((s) => !s.thumb).length);

  // My seen case on misionmascota.org (lib/sightings.ts). Re-read when the case changes: sending follows a save.
  let sent = $state<SentSighting | null>(null);
  $effect(() => {
    const cur = c;
    let live = true;
    if (!cur?.mine || cur.kind !== 'S') sent = null;
    else
      void getSentSighting(cur.id).then((s) => {
        if (!live) return;
        sent = s;
        if (s && !s.refused && !s.archived) void refreshSighting(cur.id).then((r) => live && (sent = r));
      });
    sendReasons = [];
    return () => (live = false);
  });

  // Whether linking an account would make the next sightings skip the window, and how long the window is (staff.ts).
  let linkOffer = $state(false);
  let reviewHours = $state(0);
  $effect(() => {
    if (sent?.review !== 'pending' || !app.online) return;
    void Promise.all([siteConfig(), loadStaff()]).then(([cfg, link]) => {
      reviewHours = cfg?.review ? cfg.review_hours ?? 0 : 0;
      linkOffer = !!(cfg?.account ?? cfg?.staff) && !link;
    });
  });
  const sentDay = (t: number) => new Date(t).toLocaleDateString('es-AR', { dateStyle: 'short' });

  // Sending by hand, from here: the guards and the throttle are in resendSighting; this shows what it says.
  let sending = $state(false);
  let sendReasons = $state<string[]>([]);
  async function resend() {
    if (!c || sending) return;
    const cur = c;
    sending = true;
    sendReasons = [];
    try {
      const r = await resendSighting(cur, app.settings.sightings);
      if (c?.id !== cur.id) return;
      if (r.ok) {
        sent = r.sent;
        toast(r.already ? 'Este avistaje ya estaba en misionmascota.org.' : 'Avistaje mandado a misionmascota.org.');
      } else {
        sendReasons = r.reasons;
        sent = await getSentSighting(cur.id); // a refusal is kept there
      }
    } finally {
      sending = false;
    }
  }

  // Opening a case marks its matches as seen.
  $effect(() => {
    if (!c?.mine && !c?.watch) return;
    void (async () => {
      const d = await db();
      const rows = await d.getAllFromIndex('matches', 'a', id);
      const unseen = rows.filter((m) => !m.seen);
      for (const m of unseen) await d.put('matches', { ...m, seen: 1 });
      if (unseen.length) changed();
    })();
  });

  // Opened from the weekly question's "Sigo buscando" button: answer it once, then drop it from the address so a
  // reload does not answer again. "latido=1" or "=no" only bring the question into view.
  const latido = $derived(route.name === 'caso' ? route.query.get('latido') : null);
  let answered = '';
  $effect(() => {
    if (latido !== 'sigo' || !c || answered === c.id) return;
    answered = c.id;
    history.replaceState(null, '', `#/caso/${encodeURIComponent(c.id)}?latido=1`);
    if (!asksAbout(c)) return;
    void beat($state.snapshot(c) as typeof c).then(
      () => toast(c.kind === 'L' ? 'Gracias. Tu caso sigue activo y viaja con lo que compartas.' : 'Gracias. El caso sigue activo y viaja con lo que compartas.', 4500),
      () => toast('No se pudo guardar. Probá de nuevo.'),
    );
  });
  /** "ayer, el domingo 6 de diciembre de 2026, en Palermo (Buenos Aires)": one pair of parentheses at most. */
  const whenWhere = (x: PetCase) => {
    const place = [x.zone, x.city].filter(Boolean).join(', ');
    const where = place ? `, en ${place}${x.state ? ` (${x.state})` : ''}` : x.state ? `, en ${x.state}` : '';
    return `${agoText(x.date, today())}, el ${longDate(x.date)}${where}`;
  };
  const lifeSign = (t: number) => {
    const d = Math.floor((Date.now() - t) / 86400000);
    return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;
  };


  async function share() {
    if (!c) return;
    const msg = dataMsg([c], { photos: true, hd: false }); // HD photo is too big for QR
    if (askFollow) msg.f = [c.id];
    shareFrames = toFrames(await pack(msg));
  }

  async function setStatus(st: 'A' | 'R' | 'I') {
    if (!c) return;
    const id = c.id;
    await putCase(await signCase({ ...$state.snapshot(c), st, v: c.v + 1, t: Date.now() }));
    if (st !== 'A' && c.st === 'A' && c.mine) void countClosed(st);
    const msg = st === 'R' ? '¡Qué alegría! Al compartir, los demás teléfonos también lo van a ver como reunido.' : 'Caso actualizado.';
    // My last open lost/found case just closed: no role left, so offer the one that is chosen.
    if (st !== 'A' && !seekers(app.cases).some((x) => x.id !== id)) offerVolunteer(msg);
    else toast(msg);
    // The post on misionmascota.org follows; offline, it goes out when the phone reconnects.
    if (st !== 'A') {
      void closeOnSite(c.id, st).catch((e) =>
        toast(e instanceof TypeError ? 'Cuando haya conexión, avisamos a misionmascota.org que cerraste el caso.' : `misionmascota.org: ${(e as Error).message}`, 5000),
      );
    }
  }

  /** The newest reunion record naming this case, confirmed first (reunions.ts). */
  const reunion = $derived(c ? app.reunions.filter((r) => r.a === c!.id || r.b === c!.id).sort((x, y) => +confirmed(y) - +confirmed(x) || y.t - x.t)[0] : undefined);

  /** "Nos reencontramos con este caso": signs the reunion for the other author to confirm, then closes mine as usual. */
  async function reunite(other: PetCase) {
    if (!c) return;
    await startReunion($state.snapshot(c) as PetCase, $state.snapshot(other) as PetCase);
    toast('Listo. Cuando le llegue, la otra parte puede confirmarlo.');
    close('R');
  }

  /** Closing asks once first (CloseConfirm). */
  const close = (st: 'R' | 'I') => (confirmClose = st);

  async function toggleWatch() {
    if (!c) return;
    const on = !c.watch;
    if (!(await setWatch([c.id], on)).length && on) return toast(`Ya seguís ${MAX_WATCH} casos, el máximo. Dejá de seguir alguno para sumar este.`, 5000);
    toast(on ? 'Lo seguís: te avisamos si aparece una comparación para revisar' : 'Ya no lo seguís');
  }

  /** Share with a "follow this" hint (follow.ts): the other phone follows the case as soon as it gets it. */
  let askFollow = $state(false);

  let packing = $state(false);
  async function shareAsFile() {
    if (!c) return;
    packing = true;
    try {
      const how = await shareFile(await makeBundleFile([$state.snapshot(c) as typeof c], { follow: askFollow }));
      if (how === 'downloaded') toast('Archivo descargado. Mandalo por WhatsApp, mail o Bluetooth; el otro teléfono lo abre con la app.', 6000);
    } catch {
      toast('No se pudo armar el archivo');
    } finally {
      packing = false;
    }
  }

  function exportMeidam() {
    if (!c) return;
    const blob = new Blob([JSON.stringify(toMeidam(c), null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `caso-${c.id}.meidam.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function searchOnline() {
    if (!c) return;
    searching = true;
    try {
      online = await matchOnline(c);
    } catch (e) {
      toast((e as Error).message, 5000);
    } finally {
      searching = false;
    }
  }

  async function keep(m: OnlineMatch) {
    await saveMM([m.pet]);
    toast('Guardado en este teléfono: viaja cuando compartas');
  }

  const rowOf = (m: Scored & { b: { id: string } }) => ({
    a: id, b: m.b.id, score: m.score, reasons: [...m.reasons], km: m.km, days: m.days, at: Date.now(), seen: 1 as const,
  });

  function discard(m: Scored & { b: { id: string } }) {
    const row = rowOf(m);
    void setDiscarded(row, 1);
    toast('Comparación descartada', 6000, { label: 'Deshacer', run: () => void setDiscarded(row, 0) });
  }

  async function remove() {
    await deleteCase(id);
    toast('Caso borrado de este teléfono');
    go('');
  }
</script>

<header class="bar">
  <button class="icon" onclick={back} aria-label="Volver">‹</button>
  <h1>{c ? `${SPECIES[c.sp]} ${KIND[c.kind].toLowerCase()}` : 'Caso'}</h1>
</header>

{#if !c}
  <p class="empty">Este caso no está en el teléfono (puede haber vencido).</p>
{:else if shareFrames}
  <section class="share">
    <h2>Compartir este caso</h2>
    <p class="help">En el otro teléfono: abrir la app → Compartir → Escanear.{askFollow ? ' Al leerlo, ese teléfono va a seguir el caso.' : ''}</p>
    <QrShow frames={shareFrames} fps={app.settings.fps} />
    <button class="btn wide" onclick={() => (shareFrames = null)}>Listo</button>
  </section>
{:else}
  {#if c.photo || c.photoUrl}
    <button class="pic" onclick={() => (zoom = 0)} aria-label="Ver foto en grande"><Photo {c} big hd /></button>
  {:else}
    <Photo {c} big />
  {/if}
  {#if shots.length}
    <div class="strip">
      {#each shots as s, i (i)}
        <button class="pic" onclick={() => s.thumb && (zoom = i + 1)} disabled={!s.thumb} aria-label="Ver foto {i + 2} en grande"><Bytes bytes={s.thumb} /></button>
      {/each}
    </div>
    {#if missing}<p class="help">{missing === 1 ? 'Falta 1 foto' : `Faltan ${missing} fotos`}: llegan cuando este teléfono se conecte directo con otro que las tenga.</p>{/if}
  {/if}
  {#if zoom != null}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="zoom" onclick={() => (zoom = null)} role="dialog" aria-label="Foto" tabindex="-1">
      {#if zoom === 0}
        <Photo {c} hd fit />
      {:else}
        <Bytes bytes={shots[zoom - 1]?.hd ?? shots[zoom - 1]?.thumb ?? null} fit />
      {/if}
      <button class="icon close" onclick={() => (zoom = null)} aria-label="Cerrar">×</button>
    </div>
  {/if}

  <section class="head">
    <div class="tags">
      <span class="kind k{c.kind}">{KIND_TAG[c.kind]}</span>
      <span class="pill">{STATUS[c.st]}</span>
      {#if c.src === 'mm'}<span class="pill">misionmascota.org</span>{:else if c.src === 'peer'}<span class="pill">recibido por QR</span>{/if}
      {#if fichaId(c.url)}<span class="pill" title="Publicación en misionmascota.org">MMN #{fichaId(c.url)}</span>{/if}
    </div>
    <h2>{c.name || SPECIES[c.sp]}</h2>
    <p>{KIND_VERB[c.kind]} {whenWhere(c)}.</p>
    {#if !c.mine && c.au !== MM_AUTHOR}
      {@const lvl = levelOf(app.contacts[c.au])}
      <p class="author">Publicado por <PersonChip pk={c.au} link />{#if lvl}<small> · {LEVEL_LABEL[lvl]}</small>{/if}</p>
      {#if c.via?.p && c.via.p !== c.au}<p class="help">Te lo pasó <a href="#/persona/{encodeURIComponent(c.via.p)}">{nameOf(c.via.p, app.contacts)}</a>.</p>{/if}
    {/if}
    {#if !c.mine && c.au !== MM_AUTHOR && c.st === 'A' && c.kind !== 'S'}
      <p class="help">Quien lo publicó dio señales {lifeSign(c.t)}.</p>
    {/if}
  </section>

  {#if c.mine && c.st === 'A'}
    {@const held = app.reach[c.id]}
    {@const carried = sitePetId(c) !== null ? reachOf(c.id, app.carries) : 0}
    <div class="reach">
      {#if held}
        <p><span aria-hidden="true">📱</span> <b>Tu caso está guardado en unos {held.now} teléfonos</b>{#if growth(held)} <span class="up">({growth(held)} desde la semana pasada)</span>{/if}</p>
      {/if}
      <p class="help">
        {#if carried}{carried} lo recibi{carried === 1 ? 'ó' : 'eron'} en persona, de mano en mano.{/if}
        {held || carried ? 'Compartilo con alguien más para que llegue más lejos.' : 'Compartilo de teléfono a teléfono: cada teléfono que lo guarda lo pasa a otros.'}
      </p>
    </div>
  {/if}
  {#if c.mine}
    {#key c.id}<HeartbeatAsk {c} focus={latido === '1' || latido === 'no'} onclose={close} />{/key}
    <AdoptAsk {c} />
    <ReunionAsk caseId={c.id} />
  {/if}
  {#if reunion}
    <p class="reunited">
      {confirmed(reunion) ? 'Reencuentro confirmado por las dos partes' : 'Reencuentro anunciado, falta que la otra parte lo confirme'}:
      <a href="#/caso/{encodeURIComponent(reunion.a === c.id ? reunion.b : reunion.a)}">ver el otro caso</a>.
    </p>
  {/if}

  {#if c.kind === 'F' && c.st === 'A' && (c.keep || c.adopt)}
    {@const kl = keepLabel(c, today())}
    <div class="foster">
      {#if kl}<p><b>{kl}</b>. {c.mine ? 'Lo ven quienes reciben el caso.' : 'Después de esa fecha quien lo cuida no puede seguir teniéndolo.'}</p>{/if}
      {#if c.adopt}<p><b>Busca hogar</b> si no aparece su familia.</p>{/if}
    </div>
  {/if}

  <dl class="facts">
    <dt>Sexo</dt><dd><SexIcon sex={c.sex} />{SEX[c.sex]}</dd>
    {#if c.size}<dt>Tamaño</dt><dd>{SIZE[c.size]}</dd>{/if}
    {#if c.colors.length}<dt>Colores</dt><dd>{c.colors.map((h) => COLOR_BY_HEX.get(h)?.name ?? h).join(', ')}</dd>{/if}
    {#if c.coat != null}<dt>Pelo</dt><dd>{COAT[c.coat]}</dd>{/if}
    {#if c.pat}<dt>Patrón</dt><dd>{PATTERN[c.pat]}</dd>{/if}
    {#if c.breed}<dt>Raza</dt><dd>{c.breed}</dd>{/if}
    {#if c.dob}{@const y = yearsOld(c.dob, today())}<dt>Edad</dt><dd>{y < 1 ? 'Menos de 1 año' : `${y} ${y === 1 ? 'año' : 'años'}`} (aprox.)</dd>{/if}
    {#if c.tail != null}<dt>Cola</dt><dd>{TAIL[c.tail]}</dd>{/if}
    {#if c.eyes}<dt>Ojos</dt><dd>{EYE_BY_HEX.get(c.eyes)}{c.eyes2 ? ` y ${EYE_BY_HEX.get(c.eyes2)?.toLowerCase()}` : ''}</dd>{/if}
    {#if c.neu}<dt>Castrado/a</dt><dd>{YNU_LABEL[c.neu]}</dd>{/if}
    {#if c.collar}<dt>Collar</dt><dd>{YNU_LABEL[c.collar]}{c.collarHex ? `, ${COLLAR_BY_HEX.get(c.collarHex)?.toLowerCase()}` : ''}</dd>{/if}
    {#if c.idtag}<dt>Chapita</dt><dd>{YNU_LABEL[c.idtag]}</dd>{/if}
  </dl>
  {#if c.desc}<p class="desc">{c.desc}</p>{/if}
  {#if c.lat != null && c.lng != null}
    {@const p = c.mine ? { lat: c.lat, lng: c.lng } : blur(c.lat, c.lng)}
    <section class="where">
      <MapBox
        spots={[{ id: c.id, ...p, kind: c.kind, radius: c.mine ? 100 : BLUR_M }]}
        view={{ ...p, zoom: c.mine ? 16 : 14 }}
        height="200px"
        label="Zona del caso"
      />
      <p class="help">
        {c.mine ? 'Tu ubicación guardada (±100 m). En el mapa general, los demás la ven con ~1 km de margen.' : 'Zona aproximada (~1 km): la ubicación exacta no se muestra.'}
        <a href="#/mapa?c={encodeURIComponent(c.id)}">Ver en el mapa</a>
      </p>
    </section>
  {/if}
  {#if c.contact}
    <div class="contact">
      <strong>Contacto público</strong>
      <ul>
        {#each parse(c.contact) as ch (format(ch))}
          {@const link = href(ch)}
          <li><small>{CHANNEL_TYPES[ch.type].label}</small> {#if link}<a href={link} target="_blank" rel="noopener">{ch.value}</a>{:else}{ch.value}{/if}</li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if c.links?.length || (c.mine && c.src === 'me')}
    <section class="links">
      {#if c.links?.length}
        <strong>También publicado en</strong>
        <LinkChips links={c.links} />
      {/if}
      {#if c.mine && c.src === 'me'}
        {#if editLinks}
          {#key c.v}<LinkEditor links={[...(c.links ?? [])]} onchange={saveLinks} />{/key}
          <button class="btn ghost small" onclick={() => (editLinks = false)}>Listo</button>
        {:else}
          <button class="btn small" onclick={() => (editLinks = true)}>{c.links?.length ? 'Editar links' : '+ Agregar link a Facebook, Instagram, TikTok…'}</button>
        {/if}
      {/if}
    </section>
  {/if}
  {#if dupes.length}
    <section class="dupes">
      <strong>¿Duplicado?</strong>
      <p class="help">{dupes.length === 1 ? 'Otro caso tiene' : `Otros ${dupes.length} casos tienen`} el mismo link: puede ser el mismo animal publicado dos veces.{c.mine ? ' Si es así, contactá a quien lo publicó.' : ''}</p>
      <div class="cards">
        {#each dupes as d (d.id)}<CaseCard c={d} />{/each}
      </div>
    </section>
  {/if}
  {#if c.mine && c.st === 'A' && !comparable(c)}
    <p class="incomplete">
      Faltan el tamaño o el color: sin ellos este caso no se compara con ningún otro.
      <a href="#/editar/{encodeURIComponent(c.id)}">Completá tamaño, color y sexo</a>.
    </p>
  {/if}
  {#if c.src === 'peer' && c.au === MM_AUTHOR}
    <p class="help">Copia recibida de otro teléfono. Confirmá los datos en misionmascota.org antes de actuar.</p>
  {/if}

  <label class="follow-ask">
    <input type="checkbox" bind:checked={askFollow} />
    <span>Que quien lo reciba lo siga <small>(le avisamos de cada comparación para revisar; puede dejar de seguirlo cuando quiera)</small></span>
  </label>
  <div class="actions">
    <button class="btn primary" onclick={share}>Compartir por QR</button>
    <button class="btn" onclick={shareAsFile} disabled={packing}>{packing ? 'Armando…' : 'Enviar como archivo'}</button>
    {#if c.url}<a class="btn" href={siteLink(c.url)} target="_blank" rel="noopener">Ver en misionmascota.org</a>{/if}
    {#if c.mine}
      {#if c.st === 'A'}
        <button class="btn" onclick={() => close('R')}>¡Nos reunimos!</button>
        <a class="btn" href="#/editar/{encodeURIComponent(c.id)}">Editar</a>
      {:else}
        <button class="btn" onclick={() => setStatus('A')}>Reabrir</button>
      {/if}
    {:else}
      <button class="btn" onclick={toggleWatch}>{c.watch ? 'Dejar de seguir' : 'Seguir este caso'}</button>
      <button class="btn" onclick={() => toggleChecked(c.id)} aria-pressed={isChecked(c.id)}>{isChecked(c.id) ? 'Quitar revisado' : 'Marcar como revisado'}</button>
      {#if c.au !== MM_AUTHOR}<button class="btn ghost" onclick={() => (reporting = !reporting)}>Denunciar</button>{/if}
    {/if}
    {#if c.mine || c.watch}
      <button class="btn" onclick={searchOnline} disabled={!app.online || searching}>{searching ? 'Buscando…' : 'Buscar en misionmascota.org'}</button>
    {/if}
    <button class="btn ghost" onclick={exportMeidam}>Exportar MEIDAM-AR</button>
  </div>
  {#if reporting && !c.mine}<ReportCase {c} onclose={() => (reporting = false)} />{/if}

  {#if !c.mine && (c.watch || app.settings.volunteer || trackOf(c.id))}
    {@const tr = trackOf(c.id)}
    <section class="track">
      <h2>Mi seguimiento</h2>
      <div class="chips" role="group" aria-label="Estado">
        {#each TRACK_ORDER as s (s)}
          <button class:on={tr?.s === s} aria-pressed={tr?.s === s} onclick={() => setTrack(c.id, { s: tr?.s === s ? null : s })}>{TRACK_STATUS[s]}</button>
        {/each}
      </div>
      <textarea
        rows="3"
        maxlength={NOTE_MAX}
        placeholder="Notas: con quién hablaste, qué falta…"
        aria-label="Notas privadas"
        value={tr?.n ?? ''}
        onchange={(e) => setTrack(c.id, { n: (e.currentTarget as HTMLTextAreaElement).value.trim() })}
      ></textarea>
      <p class="help">Solo lo ves vos: no viaja con el caso. Va en el respaldo.{#if !c.watch} Elegir un estado también sigue el caso.{/if}</p>
    </section>
  {/if}

  {#if c.mine}
    <CloseConfirm {c} bind:st={confirmClose} onconfirm={setStatus} />
  {/if}

  {#if c.mine && c.src === 'me' && c.kind === 'S'}
    {#if sent && !sent.refused}
      {#if sent.archived}
        <p class="help">Archivado en misionmascota.org: pasaron meses sin novedades y ya no se muestra allá (mandado el {sentDay(sent.at)}). Sigue viajando de teléfono a teléfono.</p>
      {:else if sent.review === 'pending'}
        <p class="help">En revisión en misionmascota.org: el equipo lo mira antes de mostrarlo{reviewHours ? ` (hasta ${reviewHours} h desde el ${sentDay(sent.at)})` : ''}.</p>
        {#if linkOffer}<p class="help"><a href="#/ajustes?seccion=cuenta">Vinculá tu cuenta</a> y tus próximos avistajes se publican al instante.</p>{/if}
      {:else if sent.review === 'trusted'}
        <p class="help">Publicado en misionmascota.org con tu cuenta el {sentDay(sent.at)}.</p>
      {:else if sent.review === 'approved'}
        <p class="help">Publicado en misionmascota.org (mandado el {sentDay(sent.at)}, revisado por el equipo).</p>
      {:else if sent.review === 'rejected'}
        <p class="help">misionmascota.org no lo publicó: el equipo lo revisó y lo dejó oculto. Sigue viajando de teléfono a teléfono.</p>
      {:else}
        <p class="help">Mandado a misionmascota.org como avistaje el {sentDay(sent.at)}.</p>
      {/if}
    {:else}
      {#if sent?.refused && !sendReasons.length}
        <div class="help error" role="status">
          misionmascota.org no tomó este avistaje:
          <ul>{#each sent.reasons ?? [sent.refused] as r}<li>{r}</li>{/each}</ul>
        </div>
      {/if}
      {#if sendReasons.length}
        <div class="help error" role="alert">
          No se pudo mandar a misionmascota.org:
          <ul>{#each sendReasons as r}<li>{r}</li>{/each}</ul>
        </div>
      {/if}
      <button class="btn wide" onclick={resend} disabled={sending}>{sending ? 'Mandando…' : sent?.refused ? 'Volver a mandar a misionmascota.org' : 'Mandar a misionmascota.org'}</button>
    {/if}
  {/if}

  {#if canPublish(c)}
    {#key c.id}<PublishToSite {c} open={route.query.get('publicar') === '1'} onclose={setStatus} />{/key}
  {/if}

  <Knocks {c} />

  <section>
    <div class="mhead">
      <h2>Comparaciones para revisar en este teléfono</h2>
      {#if all.length}<ViewToggle />{/if}
    </div>
    {#if found.length}
      <p class="help">
        {c.mine ? 'Si alguna no es, deslizala a la izquierda o tocá × para descartarla (cuenta como un «No es» que ven los demás). ' : c.watch ? 'Si alguna no es, deslizala a la izquierda o tocá × para descartarla. ' : ''}¿Te parece que alguna es el mismo animal? Votá: tu voto viaja con los casos y ayuda a que sus dueños la vean primero.
      </p>
      <div class="cards" class:grid>
        {#each found as m (m.b.id)}
          <div class="cand">
            {#if c.mine || c.watch}
              <Swipe onswipe={() => discard(m)} label="Descartar">
                <CaseCard c={m.b} score={m.score} {grid} extra={m.reasons.slice(0, 3).join(' · ')} />
              </Swipe>
            {:else}
              <CaseCard c={m.b} score={m.score} {grid} extra={m.reasons.slice(0, 3).join(' · ')} />
            {/if}
            <VoteBar a={c.id} b={m.b.id} />
            {#if c.mine && c.st === 'A' && canPair(c, m.b, app.pk, MM_AUTHOR) && !reunion}
              <button class="btn small reunite" onclick={() => reunite(m.b)}>Nos reencontramos con este caso</button>
            {/if}
          </div>
        {/each}
      </div>
    {:else}
      <p class="help">{hidden.length ? 'No quedan comparaciones sin descartar.' : 'Ninguna por ahora. Cuantos más teléfonos comparta, más casos llegan. La comparación se repite sola cada vez que entran casos nuevos.'}</p>
    {/if}
    {#if hidden.length}
      <button class="btn ghost small" onclick={() => (showHidden = !showHidden)} aria-expanded={showHidden}>
        {showHidden ? 'Ocultar descartadas' : `Ver descartadas (${hidden.length})`}
      </button>
      {#if showHidden}
        <div class="cards hidden" class:grid>
          {#each hidden as m (m.b.id)}
            <div class="restore">
              <CaseCard c={m.b} score={m.score} {grid} extra={m.reasons.slice(0, 3).join(' · ')} />
              <button class="btn small" onclick={() => setDiscarded(rowOf(m), 0)}>Restaurar</button>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </section>

  {#if online}
    <section>
      <h2>En misionmascota.org</h2>
      {#if online.length}
        <div class="list">
          {#each online as m (m.pet.id)}
            {@const local = app.cases.find((x) => x.id === `mm:${m.pet.id}`)}
            <div class="online">
              <a href={siteLink(m.pet.url)} target="_blank" rel="noopener" class="oc">
                {#if m.pet.photo?.thumbnail}<img src={m.pet.photo.thumbnail} alt="" loading="lazy" />{/if}
                <span><strong>{m.score}%</strong> · {m.pet.location.city ?? m.pet.location.province} · {m.pet.dates.event_at}<br /><small>{m.reasons.map(reasonEs).join(' · ')}</small></span>
              </a>
              {#if !local}<button class="btn small" onclick={() => keep(m)}>Guardar</button>{/if}
            </div>
          {/each}
        </div>
      {:else}
        <p class="help">Sin resultados en misionmascota.org.</p>
      {/if}
    </section>
  {/if}

  <section class="danger">
    {#if c.mine && c.st === 'A'}
      <button class="btn ghost" onclick={() => close('I')}>Cerrar el caso (ya no busco)</button>
    {/if}
    {#if confirmDelete}
      <p class="help">{c.mine ? 'Se borra de este teléfono. Las copias en otros teléfonos siguen hasta que venzan; para avisarles, mejor cerrá el caso y compartí.' : 'Se borra solo de este teléfono.'}</p>
      <div class="row">
        <button class="btn danger" onclick={remove}>Sí, borrar</button>
        <button class="btn ghost" onclick={() => (confirmDelete = false)}>No</button>
      </div>
    {:else}
      <button class="btn ghost" onclick={() => (confirmDelete = true)}>Borrar de este teléfono</button>
    {/if}
  </section>
{/if}

<style>
  .author {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
    margin: 0.4rem 0 0;
  }
  .author small {
    color: var(--muted);
  }
  .head {
    margin: 0.9rem 0 0.6rem;
  }
  .pic {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
  }
  .strip {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
  .zoom {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    background: rgb(0 0 0 / 0.92);
    padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
  }
  .zoom :global(img) {
    max-width: 100vw;
    max-height: 100vh;
  }
  .close {
    position: absolute;
    top: calc(0.75rem + env(safe-area-inset-top));
    right: 0.75rem;
    background: rgb(255 255 255 / 0.15);
    color: #fff;
  }
  .head h2 {
    margin: 0.4rem 0 0.2rem;
    font-size: 1.4rem;
  }
  .head p {
    margin: 0;
    color: var(--muted);
  }
  .tags {
    display: flex;
    gap: 0.35rem;
    flex-wrap: wrap;
  }
  .facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.3rem 1rem;
    margin: 0.8rem 0;
    padding: 0.8rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
  }
  .where {
    margin: 1rem 0;
  }
  .where .help {
    margin: 0.4rem 0 0;
  }
  .desc {
    white-space: pre-line;
  }
  .incomplete {
    margin: 0;
    padding: 0.6rem 0.8rem;
    border-left: 4px solid var(--warn);
    border-radius: 8px;
    background: var(--card);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 1rem 0 1.4rem;
  }
  .list {
    display: grid;
    gap: 0.5rem;
  }
  .mhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .hidden {
    margin-top: 0.5rem;
  }
  .cand {
    min-width: 0;
  }
  .restore {
    display: grid;
    gap: 0.3rem;
    opacity: 0.75;
  }
  section {
    margin-bottom: 1.4rem;
  }
  .foster {
    padding: 0.6rem 0.8rem;
    margin-bottom: 1rem;
    border-radius: 10px;
    border-left: 4px solid var(--found);
    background: var(--card);
  }
  .foster p {
    margin: 0.15rem 0;
  }
  .track {
    display: grid;
    gap: 0.5rem;
  }
  .track h2 {
    margin: 0;
  }
  .track .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .track textarea {
    width: 100%;
  }
  .track .help {
    margin: 0;
  }
  .online {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 0.5rem;
    border-radius: 14px;
    border: 1px solid var(--line);
    background: var(--card);
  }
  .oc {
    flex: 1;
    display: flex;
    gap: 0.6rem;
    align-items: center;
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }
  .oc img {
    width: 56px;
    height: 56px;
    border-radius: 8px;
    object-fit: cover;
  }
  .danger {
    border-top: 1px solid var(--line);
    padding-top: 1rem;
    display: grid;
    gap: 0.5rem;
  }
  .reunited {
    padding: 0.6rem 0.8rem;
    border-radius: 10px;
    background: var(--card);
    border-left: 4px solid var(--found);
  }
  .reunite {
    margin-top: 0.4rem;
  }
  .follow-ask {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    margin: 0.5rem 0;
  }
  .follow-ask input {
    margin-top: 0.25rem;
  }
  .follow-ask small {
    display: block;
    color: var(--muted);
  }
  .share {
    display: grid;
    gap: 0.8rem;
  }
  .links {
    display: grid;
    gap: 0.5rem;
    justify-items: start;
    margin: 1rem 0;
  }
  .links :global(ul),
  .links :global(.add),
  .links :global(.offer) {
    justify-self: stretch;
  }
  .dupes {
    padding: 0.6rem 0.8rem;
    border-left: 4px solid var(--warn);
    border-radius: 10px;
    background: var(--card);
  }
  .dupes .help {
    margin: 0.2rem 0 0.5rem;
  }
  .contact ul {
    margin: 0.3rem 0 0;
    padding-left: 1.1rem;
  }
  .contact small {
    color: var(--muted);
  }
  .reach p {
    margin: 0.25rem 0;
  }
  .reach .up {
    color: var(--brand);
    font-weight: 600;
  }
</style>
