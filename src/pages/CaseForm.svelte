<script lang="ts">
  import { countCreated } from '../lib/stats';
  import Photo from '../components/Photo.svelte';
  import LinkEditor from '../components/LinkEditor.svelte';
  import Bytes from '../components/Bytes.svelte';
  import MapBox from '../components/MapBox.svelte';
  import { untrack } from 'svelte';
  import { app, caseById, offerVolunteer, sightings, toast } from '../lib/app.svelte';
  import { putBlobs, putCase } from '../lib/db';
  import { loadShots, makeShot, type Shot } from '../lib/gallery';
  import { DAY, here, today } from '../lib/geo';
  import { registerPeriodic } from '../lib/heartbeat';
  import { makePhotos } from '../lib/image';
  import { ulid } from '../lib/ulid';
  import { signCase, MAX_EXTRA } from '../lib/wire';
  import { back, go, route } from '../lib/router.svelte';
  import {
    COAT, COLLAR_COLORS, COLOR_BY_HEX, colorsFor, dobForAge, EYE_COLORS, KIND, KIND_CAPTION, PATTERN, PROVINCES, SEX, SIZE,
    SIZES_FOR, SPECIES, TAIL, YNU_LABEL, agoText, longDate, yearsOld,
  } from '../lib/vocab';
  import type { Kind, PetCase, Sex, Species, YNU } from '../lib/types';
  import { CHANNEL_TYPES, MAX_CONTACT, format, parse, sameChannel, serialize, type Channel } from '../lib/contact';
  import { canPublish, getPublication, MIN_PHOTOS, publishGaps, siteConfig, type PublishField } from '../lib/publish';
  import { loadStaff } from '../lib/staff';
  import { breedName, breedsFor, resolveBreed } from '../lib/breeds';
  import { comparable } from '../lib/match';
  import { cleanLink } from '../lib/links';

  let { id = '' }: { id?: string } = $props();

  // The page is re-created per id ({#key} in App), so reading id once is intended.
  const existing = untrack(() => (id ? caseById(id) : undefined));
  // #/nuevo?tipo=F opens with the kind already picked (the intro's "¿Qué te trae?").
  const preset = untrack(() => route.query.get('tipo'));
  // #/nuevo?link=… comes from a link shared from another app with no case to attach it to (pages/ShareLink.svelte).
  const presetLink = untrack(() => cleanLink(route.query.get('link')));
  const blank: PetCase = {
    id: '', kind: preset === 'F' || preset === 'S' ? preset : 'L', st: 'A', sp: 'D', name: null, sex: 'U', size: null, coat: null, pat: null, colors: [],
    breed: null, desc: null, date: today(), state: app.settings.area.state ?? null, city: null, zone: null,
    lat: null, lng: null, photo: null, pd: null, photoUrl: null, hd: null, hdd: null, hdUrl: null, ph: null, contact: null, url: null,
    v: 0, t: 0, exp: 0, au: app.pk, sig: null, hops: 0, src: 'me', mine: 1, watch: 0, rx: 0,
  };
  let c = $state<PetCase>(existing ? { ...existing, colors: [...existing.colors] } : blank);
  // Sex has no default: a wrong M or F hides the real match (the engine rules out male against female), so it is
  // always a choice the person makes. An older case that never had to choose (incomplete, still "U") asks again.
  let links = $state<string[]>(existing?.links ? [...existing.links] : presetLink ? [presetLink] : []);
  let sex = $state<Sex | null>(existing && !(existing.sex === 'U' && !comparable(existing)) ? existing.sex : null);
  // The date drives matching (which cases get compared, how far apart), so it is spelled out under the field and
  // flagged while a new case still has the "today" it started with, or when it is more than a month back.
  let dateTouched = $state(!!existing);
  // Latest day allowed: refreshed whenever the field is used, so a form left open past midnight still allows today.
  let maxDay = $state(today());
  let dateFuture = $state(false);
  function dateChanged(e: Event) {
    dateTouched = true;
    maxDay = today();
    const v = (e.currentTarget as HTMLInputElement).value;
    dateFuture = !!v && v > maxDay;
    if (dateFuture) c.date = maxDay; // typed or picked past the max: back to today, and say so
  }
  const dateOld = $derived(!!c.date && Date.parse(today()) - Date.parse(c.date) > 30 * DAY);
  // Age is asked in years and kept as an approximate date of birth (MEIDAM-AR date_of_birth), so it grows on its own.
  let age = $state<number | null>(existing?.dob ? Math.max(0, yearsOld(existing.dob, existing.date)) : null);
  let odd = $state(!!existing?.eyes2); // one eye of each colour
  speciesChanged(); // older cases may carry a mini/giant cat or an orange dog
  let busy = $state(false);
  let locating = $state(false);
  let picking = $state(false);
  let error = $state('');
  // The breed list offered per species; typed text that names one catalogue breed gets its code too.
  const breedList = $derived(breedsFor(c.sp));
  const bid = $derived(resolveBreed(c.sp, c.breed));
  let shots = $state<Shot[]>([]);
  // Public channels to show: my profile's, plus any this case already shows that left the profile since.
  const shown = existing ? parse(existing.contact) : app.channels.pub;
  const offered: Channel[] = [...app.channels.pub, ...shown.filter((x) => !app.channels.pub.some((p) => sameChannel(p, x)))];
  let picked = $state<boolean[]>(offered.map((o) => shown.some((x) => sameChannel(x, o))));
  const contact = $derived(serialize(offered.filter((_, i) => picked[i])));
  if (existing?.gal) void loadShots(existing).then((s) => (shots = s));
  // Lost and found cases may also go to misionmascota.org, when the site takes them: new ones, and mine never sent.
  let siteOpen = $state(false);
  let publishToo = $state(true);
  if (app.online && (!existing || (canPublish(existing) && existing.st === 'A'))) {
    void Promise.all([siteConfig(), existing ? getPublication(existing.id) : null]).then(([cfg, pub]) => (siteOpen = !!cfg?.accepting && !pub));
  }
  // What the site would still refuse, live while the form is filled (the same check the case page makes before sending).
  const gaps = $derived(
    c.kind === 'S' ? [] : publishGaps({ ...c, sex: sex ?? 'U', gal: c.photo ? shots.filter((x) => x.thumb).map((x) => x.item) : null }),
  );
  const wantsSite = $derived(siteOpen && publishToo && c.kind !== 'S');
  const photosShort = $derived(wantsSite && gaps.some((g) => g.field === 'photos'));
  // #/editar/…?falta=photos, from the case page or a reminder: straight to the field that is missing.
  const falta = untrack(() => route.query.get('falta')) as PublishField | null;
  let flash = $state<PublishField | null>(null);
  function toField(f: PublishField) {
    const el = document.getElementById(`f-${f}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.querySelector<HTMLElement>('input:not([type=file]),select,textarea')?.focus({ preventScroll: true });
    flash = f;
    setTimeout(() => flash === f && (flash = null), 2500);
  }
  $effect(() => {
    if (falta) setTimeout(() => toField(falta), 300); // after the gallery and layout settle
  });

  async function pickMore(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])].slice(0, MAX_EXTRA - shots.length);
    input.value = '';
    for (const f of files) {
      try {
        const s = await makeShot(f);
        if (!shots.some((x) => x.item.ph === s.item.ph && x.thumb?.length === s.thumb?.length)) shots = [...shots, s];
      } catch {
        toast('No se pudo leer una de las fotos');
      }
    }
  }

  async function pickPhoto(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const { thumb, hd, ph } = await makePhotos(file);
      c.photo = thumb;
      c.hd = hd;
      c.ph = ph;
    } catch {
      toast('No se pudo leer la foto');
    }
  }

  async function locate() {
    locating = true;
    try {
      const p = await here();
      c.lat = p.lat;
      c.lng = p.lng;
    } catch (e) {
      toast((e as Error).message);
    } finally {
      locating = false;
    }
  }

  function addColor(hex: string) {
    if (c.colors.length < 3) c.colors = [...c.colors, hex];
    else toast('Hasta 3 colores. Tocá uno elegido para quitarlo.');
  }

  function removeColor(i: number) {
    c.colors = c.colors.filter((_, j) => j !== i);
  }

  /** Drops what the new species cannot have: mini/giant cats, orange dogs. */
  function speciesChanged() {
    if (c.size != null && !SIZES_FOR[c.sp].includes(c.size)) c.size = null;
    const ok = new Set(colorsFor(c.sp).map((x) => x.hex));
    if (c.colors.some((h) => !ok.has(h))) c.colors = c.colors.filter((h) => ok.has(h));
  }

  /**
   * After saving a new seen case: where it goes on misionmascota.org and how fast (docs/staff.md, account link). Linked:
   * out at once. Not linked while the site takes links: it waits for the team, and linking skips the wait. Otherwise
   * the usual thanks with the volunteer offer.
   */
  async function thankForSighting() {
    const cfg = app.settings.sightings && app.online ? await siteConfig() : null;
    if (!cfg?.sightings) return offerVolunteer('¡Gracias por avisar!');
    const link = await loadStaff();
    if (link && link.skips !== false) return toast('¡Gracias por avisar! Se publica al instante en misionmascota.org con tu cuenta.', 5000);
    if (!cfg.review) return offerVolunteer('¡Gracias por avisar!');
    if (link || !(cfg.account ?? cfg.staff)) return toast(`¡Gracias por avisar! El equipo de misionmascota.org lo revisa antes de mostrarlo${cfg.review_hours ? ` (hasta ${cfg.review_hours} h)` : ''}.`, 6000);
    toast(`¡Gracias por avisar! El equipo de misionmascota.org lo revisa antes de mostrarlo${cfg.review_hours ? ` (hasta ${cfg.review_hours} h)` : ''}. Con tu cuenta vinculada se publica al instante.`, 10000, {
      label: 'Vincular',
      run: () => go('ajustes?seccion=cuenta'),
    });
  }

  async function save(e: Event) {
    e.preventDefault();
    error = '';
    if (!sex) return (error = 'Elegí el sexo. Si no estás seguro, elegí «No sé».');
    if (c.size == null) return (error = 'Elegí el tamaño: sin él no se puede comparar con otros casos.');
    if (!c.colors.length) return (error = 'Elegí al menos un color: sin él no se puede comparar con otros casos.');
    if (!c.state && c.lat == null) return (error = 'Indicá la provincia o usá tu ubicación.');
    if (c.date > today()) return (error = 'La fecha no puede ser futura.');
    if (c.kind === 'F' && c.keep && c.keep < c.date) return (error = 'La fecha del tránsito no puede ser anterior a cuando lo encontraste.');
    if ((contact?.length ?? 0) > MAX_CONTACT) return (error = 'Los contactos elegidos no entran: quitá alguno.');
    busy = true;
    try {
      const now = Date.now();
      const clean = (s: string | null) => (s && s.trim() ? s.trim() : null);
      // Only photos whose bytes are on this phone can be kept: the signed list must not point at nothing.
      const kept = (c.photo ? $state.snapshot(shots) as Shot[] : []).filter((s) => s.thumb);
      await putBlobs(kept.flatMap((s) => (s.hd ? [s.thumb!, s.hd] : [s.thumb!])));
      const draft: PetCase = {
        ...$state.snapshot(c) as PetCase,
        sex,
        gal: kept.length ? kept.map((s) => s.item) : null,
        id: c.id || ulid(now),
        name: c.kind === 'L' ? clean(c.name) : null,
        breed: clean(c.breed), bid, desc: clean(c.desc), city: clean(c.city), zone: clean(c.zone), contact,
        links: links.length ? [...links] : null,
        dob: age == null ? null : existing?.dob && yearsOld(existing.dob, c.date) === age ? existing.dob : dobForAge(age, c.date),
        eyes2: odd && c.eyes ? c.eyes2 ?? null : null,
        idtag: c.collar === 'Y' ? c.idtag ?? null : null,
        collarHex: c.collar === 'Y' && c.kind === 'S' ? c.collarHex ?? null : null,
        v: c.v + 1,
        t: now,
        exp: Date.parse(c.date) + 90 * DAY,
        au: app.pk,
        mine: 1,
        src: 'me',
        rx: c.rx || now,
      };
      const signed = await signCase(draft);
      await putCase(signed);
      if (!existing) void countCreated(signed);
      if (signed.kind === 'S') void sightings([signed]); // to misionmascota.org as a sighting, unless off in Ajustes
      if (!existing && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Notification.requestPermission().then((p) => p === 'granted' && registerPeriodic());
      }
      if (!existing && signed.kind === 'S') void thankForSighting(); // seen is no role: say where it goes, or offer the chosen one
      else if (wantsSite && gaps.length) {
        toast(`${existing ? 'Caso actualizado' : 'Caso guardado'} en este teléfono. Todavía no está en misionmascota.org: ${gaps.length === 1 ? 'falta 1 dato' : `faltan ${gaps.length} datos`}.`, 6000);
      } else toast(existing ? 'Caso actualizado' : 'Caso guardado. Compartilo con otros teléfonos para que circule.');
      go(`caso/${encodeURIComponent(draft.id)}${wantsSite ? '?publicar=1' : ''}`);
    } catch (err) {
      error = 'No se pudo guardar: ' + (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

{#snippet swatches(list: { hex: string; name: string }[], value: string | null | undefined, set: (h: string | null) => void)}
  <div class="colors">
    {#each list as col}
      <button type="button" class:on={value === col.hex} aria-pressed={value === col.hex} onclick={() => set(value === col.hex ? null : col.hex)}>
        <i style:background={col.hex}></i>{col.name}
      </button>
    {/each}
  </div>
{/snippet}

{#snippet ynu(value: YNU | null | undefined, set: (v: YNU | null) => void)}
  <div class="seg">
    {#each ['Y', 'N', 'U'] as const as v}
      <label class:on={value === v}><input type="radio" checked={value === v} onclick={() => set(value === v ? null : v)} />{YNU_LABEL[v]}</label>
    {/each}
  </div>
{/snippet}

<header class="bar">
  <button class="icon" onclick={back} aria-label="Volver">‹</button>
  <h1>{existing ? 'Editar caso' : 'Nuevo caso'}</h1>
</header>

<form onsubmit={save}>
  <fieldset>
    <legend>¿Qué pasó?</legend>
    <div class="seg">
      {#each ['L', 'F', 'S'] as const as k}
        <label class:on={c.kind === k}><input type="radio" bind:group={c.kind} value={k as Kind} disabled={!!existing} />{k === 'L' ? 'Perdí mi mascota' : k === 'F' ? 'Encontré una' : 'Vi una suelta'}</label>
      {/each}
    </div>
    <p class="kcap c{c.kind}">{KIND_CAPTION[c.kind]}</p>
  </fieldset>

  <fieldset id={c.photo ? undefined : 'f-photos'} class:flash={flash === 'photos' && !c.photo}>
    <legend>Foto</legend>
    <label class="photo">
      <Photo {c} big />
      <input type="file" accept="image/*" onchange={pickPhoto} />
      <span class="btn">{c.photo ? 'Cambiar foto' : 'Agregar foto'}</span>
    </label>
    {#if c.photo}<button type="button" class="btn ghost" onclick={() => (c.photo = c.hd = c.ph = null)}>Quitar foto</button>{/if}
    {#if photosShort && !c.photo}<p class="help warn">Para misionmascota.org hacen falta al menos {MIN_PHOTOS} fotos: empezá por esta.</p>{/if}
    <p class="help">Solo del animal. Se guarda una versión chica, que viaja también por código QR, y una en alta calidad que pasa cuando los teléfonos se conectan directo.</p>
  </fieldset>

  {#if c.photo}
    <fieldset id="f-photos" class:flash={flash === 'photos'}>
      <legend>Más fotos <small>({shots.length}/{MAX_EXTRA})</small></legend>
      {#if shots.length}
        <div class="shots">
          {#each shots as s, i (i + ':' + s.item.ph)}
            <div class="shot">
              <Bytes bytes={s.thumb} />
              <button type="button" class="icon" onclick={() => (shots = shots.filter((_, j) => j !== i))} aria-label="Quitar esta foto">×</button>
            </div>
          {/each}
        </div>
      {/if}
      {#if shots.length < MAX_EXTRA}
        <label class="btn more">Agregar fotos<input type="file" accept="image/*" multiple onchange={pickMore} /></label>
      {/if}
      {#if photosShort}<p class="help warn">Para misionmascota.org hacen falta al menos {MIN_PHOTOS} fotos en total: tenés {1 + shots.length}.</p>{/if}
      <p class="help">Otros ángulos, manchas, collar. Ayudan a reconocerlo y a compararlo por foto. Pasan a otro teléfono cuando se conectan directo.</p>
    </fieldset>
  {/if}

  <fieldset>
    <legend>El animal</legend>
    <div class="seg">
      {#each ['D', 'C'] as const as s}
        <label class:on={c.sp === s}><input type="radio" bind:group={c.sp} value={s as Species} onchange={speciesChanged} />{SPECIES[s]}</label>
      {/each}
    </div>
    {#if c.kind === 'L'}
      <label id="f-name" class:flash={flash === 'name'}>Nombre <input bind:value={c.name} maxlength="100" autocomplete="off" /></label>
    {/if}
    <span class="lbl" id="sex-lbl"><span id="f-sex" class:flash={flash === 'sex'}>Sexo</span> <small>(obligatorio)</small></span>
    <div class="seg" role="radiogroup" aria-labelledby="sex-lbl" aria-describedby="sex-note">
      {#each ['M', 'F', 'U'] as const as s}
        <label class:on={sex === s}><input type="radio" bind:group={sex} value={s as Sex} />{SEX[s]}</label>
      {/each}
    </div>
    <p id="sex-note" class="help sex-note" class:ask={sex !== 'U'} aria-live="polite">
      {#if sex == null}Elegí uno. Si no estás seguro, «No sé» es mejor que adivinar.
      {:else if sex === 'U'}Se va a comparar con machos y con hembras.
      {:else}¿Estás seguro? Un macho nunca se compara con una hembra: si el sexo está mal, tu {c.kind === 'L' ? 'mascota' : 'caso'} no aparece en las comparaciones. Si dudás, elegí «No sé».{/if}
    </p>
    <span class="lbl" id="f-traits" class:flash={flash === 'traits'}>Tamaño <small>(obligatorio)</small></span>
    <div class="seg wrap">
      {#each SIZES_FOR[c.sp] as n}
        <label class:on={c.size === n}><input type="radio" bind:group={c.size} value={n} />{SIZE[n]}</label>
      {/each}
    </div>
    <span class="lbl">Colores <small>(obligatorio, hasta 3, el que más tiene primero; podés repetir uno si predomina)</small></span>
    <div class="slots">
      {#each [0, 1, 2] as i}
        {@const hex = c.colors[i]}
        {#if hex}
          <button type="button" class="slot on" onclick={() => removeColor(i)} aria-label="Quitar {COLOR_BY_HEX.get(hex)?.name ?? hex}">
            <b>{i + 1}</b><i style:background={hex}></i>{COLOR_BY_HEX.get(hex)?.name ?? hex}<span aria-hidden="true">×</span>
          </button>
        {:else}
          <span class="slot"><b>{i + 1}</b>{i === 0 ? 'Principal' : i === 1 ? 'Secundario' : 'Tercero'}</span>
        {/if}
      {/each}
    </div>
    <div class="colors">
      {#each colorsFor(c.sp) as col}
        <button type="button" onclick={() => addColor(col.hex)} disabled={c.colors.length >= 3}>
          <i style:background={col.hex}></i>{col.name}
        </button>
      {/each}
    </div>
    <span class="lbl">Pelo</span>
    <div class="seg wrap">
      {#each [0, 1, 2, 3] as n}
        <label class:on={c.coat === n}><input type="radio" bind:group={c.coat} value={n} />{COAT[n]}</label>
      {/each}
    </div>
    <label>Patrón
      <select bind:value={c.pat}>
        <option value={null}>No sé</option>
        {#each Object.entries(PATTERN) as [k, v]}<option value={k}>{v}</option>{/each}
      </select>
    </label>
    <label>Edad aproximada
      <select bind:value={age}>
        <option value={null}>No sé</option>
        <option value={0}>Menos de 1 año</option>
        {#each Array.from({ length: 20 }, (_, i) => i + 1) as n}<option value={n}>{n} {n === 1 ? 'año' : 'años'}</option>{/each}
      </select>
    </label>
    <span class="lbl">Cola</span>
    <div class="seg wrap">
      {#each [1, 0, null] as n}
        <label class:on={(c.tail ?? null) === n}><input type="radio" bind:group={c.tail} value={n} />{n == null ? 'No sé' : TAIL[n]}</label>
      {/each}
    </div>
    <span class="lbl">Color de ojos</span>
    {@render swatches(EYE_COLORS, c.eyes, (h) => (c.eyes = h))}
    {#if c.eyes}
      <label class="check"><input type="checkbox" bind:checked={odd} /><span>Tiene un ojo de cada color</span></label>
      {#if odd}
        <span class="lbl">Color del otro ojo</span>
        {@render swatches(EYE_COLORS, c.eyes2, (h) => (c.eyes2 = h))}
      {/if}
    {/if}
    <span class="lbl">¿Está castrado/a?</span>
    {@render ynu(c.neu, (v) => (c.neu = v))}
    <span class="lbl">¿Llevaba collar?</span>
    {@render ynu(c.collar, (v) => (c.collar = v))}
    {#if c.collar === 'Y'}
      {#if c.kind === 'S'}
        <span class="lbl">Color del collar</span>
        {@render swatches(COLLAR_COLORS, c.collarHex, (h) => (c.collarHex = h))}
      {:else}
        <p class="help">El color y cómo es el collar no se publican: sirven para comprobar quién es la familia cuando alguien la reclame. Guardalos para esa charla.</p>
      {/if}
      <span class="lbl">¿Con chapita identificatoria?</span>
      {@render ynu(c.idtag, (v) => (c.idtag = v))}
    {/if}
    <label>Raza <input bind:value={c.breed} maxlength="80" placeholder="Mestizo, caniche…" list="breeds" autocomplete="off" /></label>
    <datalist id="breeds">{#each breedList as b (b.id)}<option value={b.name}></option>{/each}</datalist>
    {#if bid != null && breedName(bid) !== c.breed?.trim()}<p class="help">Se compara como {breedName(bid)}.</p>{/if}
    <label id="f-desc" class:flash={flash === 'desc'}>Señas particulares <textarea bind:value={c.desc} maxlength="2000" rows="3" placeholder="Collar rojo, mancha en el ojo, renguea…"></textarea></label>
  </fieldset>

  <fieldset>
    <legend>Cuándo y dónde</legend>
    <label>Fecha <input type="date" bind:value={c.date} max={maxDay} required onfocus={() => (maxDay = today())} onchange={dateChanged} onblur={() => (dateTouched = true)} aria-describedby="date-long" /></label>
    {#if c.date}
      {@const long = longDate(c.date)}
      <p id="date-long" class="help date-long" class:check={!dateTouched || dateOld || dateFuture} aria-live="polite">
        <b>{long[0].toUpperCase() + long.slice(1)}</b> ({agoText(c.date, today())}).
        {#if dateFuture}No puede ser una fecha futura: quedó la de hoy.
        {:else if !dateTouched}¿Es correcta? Cambiala si no fue hoy: con esta fecha se buscan coincidencias.
        {:else if dateOld}Hace más de un mes. ¿Es correcta? Con esta fecha se buscan coincidencias.{/if}
      </p>
    {/if}
    <div class="row">
      <button type="button" class="btn" onclick={locate} disabled={locating}>{locating ? 'Buscando…' : c.lat != null ? 'Ubicación guardada ✓' : 'Usar mi ubicación'}</button>
      <button type="button" class="btn" onclick={() => (picking = !picking)} aria-expanded={picking}>{picking ? 'Ocultar mapa' : 'Elegir en el mapa'}</button>
      {#if c.lat != null}<button type="button" class="btn ghost" onclick={() => (c.lat = c.lng = null)}>Quitar</button>{/if}
    </div>
    {#if picking}
      <MapBox
        pick={c.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null}
        onpick={(p) => ((c.lat = p.lat), (c.lng = p.lng))}
        view={c.lat == null && app.settings.area.lat != null && app.settings.area.lng != null ? { lat: app.settings.area.lat, lng: app.settings.area.lng, zoom: 12 } : null}
        height="260px"
        label="Tocá el mapa donde {c.kind === 'L' ? 'se perdió' : c.kind === 'F' ? 'lo encontraste' : 'lo viste'}"
      />
      <p class="help">Tocá el mapa donde {c.kind === 'L' ? 'se perdió' : c.kind === 'F' ? 'lo encontraste' : 'lo viste'}. Acercate con los botones + y −.</p>
    {/if}
    <p class="help">Se guarda con unos 100 m de margen, nunca la dirección exacta.</p>
    <label id="f-state" class:flash={flash === 'state'}>Provincia
      <select bind:value={c.state}>
        <option value={null}>Elegí…</option>
        {#each PROVINCES as p}<option value={p}>{p}</option>{/each}
      </select>
    </label>
    <label id="f-city" class:flash={flash === 'city'}>Localidad <input bind:value={c.city} maxlength="60" /></label>
    <label>Barrio o zona <input bind:value={c.zone} maxlength="80" /></label>
  </fieldset>

  {#if c.kind === 'F'}
    <!-- The foster record (docs/roles.md): signed apart, travels with the case, only on found cases. -->
    <fieldset>
      <legend>Tránsito (opcional)</legend>
      <label>Puedo tenerlo hasta <input type="date" min={c.date} value={c.keep ?? ''} onchange={(e) => (c.keep = e.currentTarget.value || null)} /></label>
      <p class="help">Así quienes ayudan saben cuánto tiempo hay. Dejalo vacío si no tenés una fecha.</p>
      <label class="check"><input type="checkbox" checked={!!c.adopt} onchange={(e) => (c.adopt = e.currentTarget.checked ? 1 : null)} /><span>Busca hogar si no aparece su familia</span></label>
    </fieldset>
  {/if}

  <fieldset>
    <legend>También publicado en (opcional)</legend>
    <LinkEditor bind:links />
    <p class="help">Links a posts sobre este caso en Facebook, Instagram, TikTok u otro sitio. Viajan con el caso, así quien lo recibe puede ver comentarios y novedades ahí. Para tu perfil usá el contacto público.</p>
  </fieldset>

  <fieldset>
    <legend>Contacto público (opcional)</legend>
    {#if offered.length}
      {#each offered as ch, i (format(ch))}
        <label class="check"><input type="checkbox" bind:checked={picked[i]} /><span><small>{CHANNEL_TYPES[ch.type].label}</small> {ch.value}{#if !app.channels.pub.some((p) => sameChannel(p, ch))} <small>(ya no está en tus contactos)</small>{/if}</span></label>
      {/each}
      <p class="help warn">Los que marques viajan con el caso a todos los teléfonos que lo reciban y no se pueden borrar de ellos.</p>
    {:else}
      <p class="help">No tenés contactos públicos. Podés agregarlos en <a href="#/ajustes">Ajustes</a>.</p>
    {/if}
    <p class="help">Aunque no muestres ninguno, quien crea tener a tu mascota puede mandarte un aviso por la app. Tus contactos privados nunca salen de este teléfono.</p>
  </fieldset>

  {#if siteOpen && c.kind !== 'S'}
    <fieldset class="site" class:short={publishToo && gaps.length}>
      <legend>misionmascota.org (opcional)</legend>
      <label class="check"><input type="checkbox" bind:checked={publishToo} /><span>Publicar también en misionmascota.org</span></label>
      {#if publishToo}
        {#if gaps.length}
          <p class="help warn">Así como está, el sitio no lo acepta. Falta:</p>
          <ul class="todo">
            {#each gaps as g (g.field)}<li><button type="button" class="linkish" onclick={() => toField(g.field)}>{g.text}</button></li>{/each}
          </ul>
          <p class="help">Podés guardarlo igual: queda en este teléfono y lo publicás cuando lo completes.</p>
        {:else}
          <p class="help ok">✓ Tiene todo lo que pide el sitio.</p>
        {/if}
        <p class="help">Después de guardarlo te pedimos tu e-mail y te mandamos un código: el caso sale en el sitio solo cuando lo confirmás.</p>
      {/if}
    </fieldset>
  {/if}

  {#if c.kind === 'S' && app.settings.sightings}
    <p class="help">Con foto, también se manda a misionmascota.org como avistaje, sin tu nombre ni tus contactos, para compararlo con las mascotas perdidas de ahí. Se apaga en <a href="#/ajustes">Ajustes</a>.</p>
  {/if}

  {#if error}<p class="error">{error}</p>{/if}
  <button class="btn primary wide" disabled={busy}>{busy ? 'Guardando…' : existing ? 'Guardar cambios' : 'Publicar en este teléfono'}</button>
</form>

<style>
  .date-long {
    margin: -0.25rem 0 0.25rem;
  }
  .date-long.check {
    color: var(--warn);
    border-left: 3px solid var(--warn);
    padding-left: 0.5rem;
  }
  .sex-note {
    margin: -0.25rem 0 0.25rem;
  }
  .sex-note.ask {
    color: var(--warn);
    border-left: 3px solid var(--warn);
    padding-left: 0.5rem;
  }
  .kcap {
    margin: 0.5rem 0 0;
    padding: 0.5rem 0.75rem;
    border-left: 4px solid var(--kc);
    border-radius: 6px;
    background: color-mix(in srgb, var(--kc) 12%, transparent);
    font-size: 0.9rem;
    line-height: 1.35;
  }
  .cL {
    --kc: var(--lost);
  }
  .cF {
    --kc: var(--found);
  }
  .cS {
    --kc: var(--seen);
  }
  form {
    display: grid;
    gap: 1rem;
    padding-bottom: 1rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0.9rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
    display: grid;
    gap: 0.7rem;
  }
  legend {
    float: left;
    font-weight: 700;
    padding: 0;
  }
  legend + * {
    clear: both;
  }
  .lbl {
    font-size: 0.9rem;
    margin-bottom: -0.35rem;
  }
  .photo {
    position: relative;
    display: grid;
    gap: 0.5rem;
  }
  .photo input {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  .shots {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
    gap: 0.5rem;
  }
  .shot {
    position: relative;
  }
  .shot button {
    position: absolute;
    top: 2px;
    right: 2px;
    background: rgb(0 0 0 / 0.55);
    color: #fff;
    border-radius: 50%;
    width: 28px;
    height: 28px;
  }
  .more {
    position: relative;
    overflow: hidden;
  }
  .more input {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  .colors {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .colors button {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.4rem 0.6rem;
    border-radius: 99px;
    border: 1px solid var(--line);
    background: var(--bg);
    color: inherit;
    font: inherit;
    font-size: 0.85rem;
  }
  .colors button:disabled {
    opacity: 0.45;
  }
  .colors button.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    font-weight: 600;
  }
  .slots {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.4rem;
    margin-bottom: 0.5rem;
  }
  .slot {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 2.4rem;
    padding: 0.3rem 0.5rem;
    border-radius: 8px;
    border: 1px dashed var(--line);
    background: none;
    color: var(--muted, inherit);
    font: inherit;
    font-size: 0.8rem;
    text-align: left;
    overflow: hidden;
  }
  .slot.on {
    border: 1px solid var(--accent);
    color: inherit;
  }
  .slot span {
    margin-left: auto;
    opacity: 0.6;
  }
  .colors i,
  .slot i {
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid rgb(0 0 0 / 0.25);
  }
  .slot b {
    font-size: 0.7rem;
    color: var(--accent);
  }
  .warn {
    color: var(--warn);
  }
  .ok {
    color: var(--found);
  }
  .site.short {
    border-left: 4px solid var(--warn);
  }
  .todo {
    margin: 0;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.3rem;
  }
  .linkish {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    text-decoration: underline;
    cursor: pointer;
  }
  .flash {
    outline: 3px solid var(--warn);
    outline-offset: 3px;
    border-radius: 8px;
  }
  .check {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
  }
  .check input {
    margin-top: 0.25rem;
    width: 1.2rem;
    height: 1.2rem;
  }
  .check small {
    color: var(--muted);
  }
</style>
