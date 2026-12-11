<script lang="ts">
  import CaseCard from '../components/CaseCard.svelte';
  import ViewToggle from '../components/ViewToggle.svelte';
  import ListSheet from '../components/ListSheet.svelte';
  import Swipe from '../components/Swipe.svelte';
  import HeartbeatAsk from '../components/HeartbeatAsk.svelte';
  import SiteAsk from '../components/SiteAsk.svelte';
  import AdoptAsk from '../components/AdoptAsk.svelte';
  import StatsNotice from '../components/StatsNotice.svelte';
  import ReunionAsk from '../components/ReunionAsk.svelte';
  import { app, isChecked, matchesOf, toast, toggleChecked, updateSettings } from '../lib/app.svelte';
  import { needsHelp } from '../lib/needs';
  import { MAX_WATCH, setWatch } from '../lib/follow';
  import { interestOf } from '../lib/settings';
  import { TRACK_ORDER, TRACK_STATUS } from '../lib/track';
  import { activeCount, arrange, distanceOf, kmLabel, type ListPrefs } from '../lib/arrange';
  import { COLOR_BY_HEX, fold, KIND, SIZE } from '../lib/vocab';
  import { inScope, pickSeeker, scopeOf, seekers, SCOPE_KM, type ScopePart } from '../lib/roles';
  import type { Kind, PetCase, Species } from '../lib/types';

  let kind = $state<Kind | ''>('');
  let sp = $state<Species | ''>('');
  let q = $state('');
  let limit = $state(40);
  const grid = $derived(app.settings.view === 'grid');

  const volunteer = $derived(app.settings.volunteer);
  // A volunteer may follow up to 200 cases: those get their own page, Home keeps a summary of them.
  const mine = $derived(app.cases.filter((c) => c.mine || (c.watch && !volunteer)));
  const followed = $derived(app.cases.filter((c) => c.watch && !c.mine));
  const followedSummary = $derived.by(() => {
    const n = TRACK_ORDER.map((s) => [s, followed.filter((c) => app.track[c.id]?.s === s).length] as const).filter(([, k]) => k);
    return n.map(([s, k]) => `${k} ${TRACK_STATUS[s].toLowerCase()}`).join(' · ');
  });
  // Roles (docs/roles.md): with an open lost or found case of mine, the list defaults to where the other side of
  // its story would be. Each part of that scope is a removable tag; touching a kind or species chip drops that part.
  const mySeekers = $derived(seekers(app.cases));
  const seekId = $derived(pickSeeker(app.settings.seekFor, mySeekers, app.matches));
  const seek = $derived(seekId ? (mySeekers.find((c) => c.id === seekId) ?? null) : null);
  const scope = $derived(seek ? scopeOf(seek) : null);
  let off = $state(new Set<ScopePart>());
  const scoped = (p: ScopePart) => !!scope && !off.has(p);
  const drop = (p: ScopePart) => (off = new Set([...off, p]));
  $effect(() => {
    // another case to look for (or none): its whole scope applies again, the chips start over
    void seekId;
    off = new Set();
    kind = '';
    sp = '';
  });
  const dm = (d: string) => `${+d.slice(8, 10)}/${+d.slice(5, 7)}`;
  const seekLabel = (c: PetCase) => c.name || `${c.kind === 'L' ? 'Mi perdido' : 'Encontrado'} del ${dm(c.date)}`;
  const scopeTags = $derived.by(() => {
    if (!scope || !seek) return [];
    const t: { label: string; part: ScopePart }[] = [];
    if (scoped('kind')) t.push({ label: seek.kind === 'L' ? 'Encontrados y vistos' : 'Perdidos', part: 'kind' });
    if (scoped('sp')) t.push({ label: scope.sp === 'D' ? 'Perros' : 'Gatos', part: 'sp' });
    if (scoped('place') && (scope.at || scope.state)) t.push({ label: scope.at ? `A ${SCOPE_KM} km` : `En ${scope.state}`, part: 'place' });
    if (scoped('date') && scope.since) t.push({ label: `Desde el ${dm(scope.since)}`, part: 'date' });
    if (scoped('date') && scope.until) t.push({ label: `Hasta el ${dm(scope.until)}`, part: 'date' });
    return t;
  });
  /** A chip lit by the scope counts as on; touching any chip hands that filter over to the chips. */
  const kindOn = (k: Kind | '') => (k === '' ? kind === '' && !scoped('kind') : kind === k || (kind === '' && scoped('kind') && scope!.kinds.includes(k)));
  const spOn = (x: Species) => sp === x || (sp === '' && scoped('sp') && scope!.sp === x);
  function pickKind(k: Kind | '') {
    const was = kind === k;
    drop('kind');
    kind = was ? '' : k;
  }
  function pickSp(x: Species) {
    const was = spOn(x);
    drop('sp');
    sp = was ? '' : x;
  }
  let sheet = $state(false);
  const prefs = $derived(app.settings.list);
  /** Where "near" measures from: the last asked location, else the zone set in Ajustes. */
  const origin = $derived.by(() => {
    const a = app.settings.area;
    return prefs.at ?? (a.mode === 'radius' && a.lat != null && a.lng != null ? { lat: a.lat, lng: a.lng } : null);
  });
  /** Everything the search, chips and sheet let through, checked cases included. */
  const matching = $derived.by(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    const base = app.cases.filter(
      (c) =>
        !c.mine &&
        c.st === 'A' &&
        (!kind || c.kind === kind) &&
        (!sp || c.sp === sp) &&
        (!scope || inScope(c, scope, off)) &&
        (!words.length || words.every((w) => fold([c.name, c.breed, c.city, c.zone, c.state, c.desc].join(' ')).includes(w))),
    );
    return arrange(base, prefs, origin);
  });
  const nChecked = $derived(matching.reduce((n, c) => n + (c.id in app.checked ? 1 : 0), 0));
  const filtered = $derived(prefs.hideChecked ? matching.filter((c) => !(c.id in app.checked)) : matching);
  const nActive = $derived(activeCount(prefs));
  // Volunteers helping (no case of theirs selected) see first the cases in their zone that most need a hand.
  const needs = $derived(
    volunteer && !seekId ? needsHelp(app.cases, app.matches, { area: interestOf(app.settings), checked: app.checked, track: app.track, min: app.settings.minScore }) : [],
  );
  let needLimit = $state(5);
  const unfollowed = $derived(volunteer ? filtered.filter((c) => !c.watch) : []);
  const room = $derived(Math.max(0, MAX_WATCH - followed.length));
  async function followAll() {
    const ids = await setWatch(unfollowed.slice(0, room).map((c) => c.id), true);
    if (!ids.length) return toast(`Ya seguís ${MAX_WATCH} casos, el máximo.`);
    toast(`Seguís ${ids.length} caso${ids.length === 1 ? '' : 's'} más${unfollowed.length > ids.length ? ` (llegaste al máximo de ${MAX_WATCH})` : ''}`, 6000, {
      label: 'Deshacer',
      run: () => void setWatch(ids, false),
    });
  }
  const ORDER_LABEL: Record<ListPrefs['by'], string> = { date: 'Más recientes', near: 'Más cerca', size: 'Más chicos', sizeDesc: 'Más grandes' };
  /** Removable summary of what the sheet changed, so it is clear why the list looks the way it does. */
  const tags = $derived.by(() => {
    const t: { label: string; hex?: string; clear: Partial<ListPrefs> }[] = [];
    if (prefs.by !== 'date') t.push({ label: ORDER_LABEL[prefs.by], clear: { by: 'date' } });
    for (const hex of prefs.colors) t.push({ label: COLOR_BY_HEX.get(hex)?.name ?? hex, hex, clear: { colors: prefs.colors.filter((h) => h !== hex) } });
    if (prefs.sizes.length) t.push({ label: [...prefs.sizes].sort().map((s) => SIZE[s]).join(', '), clear: { sizes: [] } });
    if (prefs.sex) t.push({ label: prefs.sex === 'M' ? 'Machos' : 'Hembras', clear: { sex: '' } });
    if (prefs.hideChecked) t.push({ label: 'Sin revisados', clear: { hideChecked: false } });
    if (prefs.days) t.push({ label: `Últimos ${prefs.days} días`, clear: { days: 0 } });
    return t;
  });
  const clearTag = (patch: Partial<ListPrefs>) => updateSettings({ list: { ...app.settings.list, ...patch } });
  const distExtra = (c: (typeof app.cases)[number]) => {
    if (prefs.by !== 'near') return undefined;
    const d = distanceOf(c, origin);
    return d == null ? undefined : kmLabel(d);
  };
  $effect(() => {
    // back to the first page when filters change
    void [kind, sp, q, prefs, seekId, off];
    limit = 40;
  });
</script>

<header class="bar">
  <h1 class="brand"><img src="./icons/logo-horizontal.png" alt="Misión Mascota" width="173" height="36" /></h1>
  {#if !app.online}<span class="pill">Sin conexión</span>{/if}
</header>

<StatsNotice />

{#if mine.length}
  <section>
    <h2>Mis casos</h2>
    {#each mine as c (c.id)}<HeartbeatAsk {c} compact /><AdoptAsk {c} compact />{#if c.mine}<SiteAsk {c} />{/if}{/each}
    <ReunionAsk compact />
    <div class="cards" class:grid>
      {#each mine as c (c.id)}
        {@const m = matchesOf(c.id)}
        <CaseCard {c} {grid} extra={m.length ? `${m.length} ${m.length > 1 ? 'comparaciones' : 'comparación'} para revisar · mejor ${m[0].score}%` : 'Sin comparaciones para revisar todavía'} />
      {/each}
    </div>
  </section>
{/if}

{#if volunteer && followed.length}
  <a class="followed" href="#/seguidos">
    <span><b>Casos que seguís ({followed.length})</b>{#if followedSummary}<small>{followedSummary}</small>{/if}</span>
    <span aria-hidden="true">›</span>
  </a>
{/if}

{#if needs.length}
  <section>
    <h2>Necesitan ayuda</h2>
    <p class="hint">En tu zona, los que más ganan con una mano. Deslizá a la derecha para marcarlo como revisado.</p>
    <div class="cards" class:grid>
      {#each needs.slice(0, needLimit) as x (x.c.id)}
        <Swipe dir="right" label="Revisado" onswipe={() => toggleChecked(x.c.id)}>
          <CaseCard c={x.c} {grid} extra={x.why.join(' · ')} />
        </Swipe>
      {/each}
    </div>
    {#if needs.length > needLimit}<button class="btn wide" onclick={() => (needLimit += 10)}>Ver más ({needs.length - needLimit})</button>{/if}
  </section>
{/if}

<section>
  <div class="filters">
    {#if mySeekers.length}
      <div class="chips seek" role="group" aria-label="Buscando para">
        <span class="lbl">Buscando para</span>
        {#each mySeekers as c (c.id)}
          <button class:on={seekId === c.id} aria-pressed={seekId === c.id} onclick={() => updateSettings({ seekFor: c.id })}>
            <i class="k{c.kind}"></i>{seekLabel(c)}
          </button>
        {/each}
        <button class:on={!seekId} aria-pressed={!seekId} onclick={() => updateSettings({ seekFor: 'all' })}>{app.settings.volunteer ? 'Ayudar' : 'Todos'}</button>
      </div>
    {/if}
    <input type="search" placeholder="Buscar barrio, raza, nombre…" bind:value={q} aria-label="Buscar" />
    <div class="chips" role="group" aria-label="Tipo">
      <button class:on={kindOn('')} onclick={() => pickKind('')}>Todos</button>
      {#each ['L', 'F', 'S'] as const as k}
        <button class:on={kindOn(k)} onclick={() => pickKind(k)}>{KIND[k]}s</button>
      {/each}
      <span class="sep"></span>
      <button class:on={spOn('D')} onclick={() => pickSp('D')}>Perros</button>
      <button class:on={spOn('C')} onclick={() => pickSp('C')}>Gatos</button>
    </div>
  </div>

  {#if !app.cases.length}
    <div class="empty">
      <p><strong>Todavía no hay casos en este teléfono.</strong></p>
      <p>Publicá el tuyo, traé casos de otro teléfono con un código QR, o importá los de misionmascota.org.</p>
      <div class="row">
        <a class="btn primary" href="#/nuevo">Publicar un caso</a>
        <a class="btn" href="#/sync">Recibir casos</a>
        <a class="btn" href="#/ajustes">Importar</a>
      </div>
    </div>
  {:else}
    <div class="counthead">
      <p class="count">
        {filtered.length} caso{filtered.length === 1 ? '' : 's'} activos en este teléfono{#if nChecked}<br />{nChecked} revisado{nChecked === 1 ? '' : 's'}{prefs.hideChecked ? (nChecked === 1 ? ' oculto' : ' ocultos') : ''}{/if}
      </p>
      <div class="tools">
        <button class="sortbtn" class:on={nActive > 0} onclick={() => (sheet = true)} aria-label="Ordenar y filtrar" title="Ordenar y filtrar" aria-haspopup="dialog">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
          {#if nActive}<span class="badge">{nActive}</span>{/if}
        </button>
        <ViewToggle />
      </div>
    </div>
    {#if tags.length || scopeTags.length}
      <div class="tags chips" aria-label="Orden y filtros aplicados">
        {#each scopeTags as t (t.label)}
          <button class="scope" onclick={() => drop(t.part)} aria-label="Quitar {t.label}">{t.label}<span aria-hidden="true">✕</span></button>
        {/each}
        {#each tags as t (t.label)}
          <button onclick={() => clearTag(t.clear)} aria-label="Quitar {t.label}">
            {#if t.hex}<i style:background={t.hex}></i>{/if}{t.label}<span aria-hidden="true">✕</span>
          </button>
        {/each}
      </div>
    {/if}
    {#if unfollowed.length && room}
      <button class="btn small followall" onclick={followAll}>Seguir {Math.min(unfollowed.length, room) === unfollowed.length ? 'todos' : 'los primeros'} ({Math.min(unfollowed.length, room)})</button>
    {/if}
    {#if !nChecked && !Object.keys(app.checked).length && filtered.length}
      <p class="hint">Deslizá un caso a la derecha para marcarlo como revisado; deslizalo otra vez para desmarcarlo.</p>
    {/if}
    <div class="cards" class:grid>
      {#each filtered.slice(0, limit) as c (c.id)}
        <Swipe dir="right" label={isChecked(c.id) ? 'Quitar revisado' : 'Revisado'} onswipe={() => toggleChecked(c.id)}>
          <CaseCard {c} {grid} extra={distExtra(c)} />
        </Swipe>
      {/each}
    </div>
    {#if filtered.length > limit}
      <button class="btn wide" onclick={() => (limit += 60)}>Ver más</button>
    {/if}
    {#if !filtered.length && prefs.hideChecked && nChecked}
      <p class="none">Ya revisaste todos los casos de esta lista. <button class="link" onclick={() => updateSettings({ list: { ...prefs, hideChecked: false } })}>Mostrar revisados</button></p>
    {:else if !filtered.length && scopeTags.length}
      <p class="none">Todavía no hay casos que coincidan con lo que buscás. Te avisamos si aparece una comparación. <button class="link" onclick={() => updateSettings({ seekFor: 'all' })}>Ver todos los casos</button></p>
    {:else if !filtered.length && nActive}
      <p class="none">Ningún caso con estos filtros. <button class="link" onclick={() => (sheet = true)}>Cambiar filtros</button></p>
    {/if}
  {/if}
</section>

<ListSheet bind:open={sheet} count={filtered.length} />

<style>
  .brand {
    margin: 0;
    line-height: 0;
  }
  .brand img {
    height: 36px;
    width: auto;
  }
  /* The logo is grey ink on transparent: lighten it on dark backgrounds. */
  :global([data-theme='dark']) .brand img {
    filter: invert(1) brightness(1.1);
  }
  section {
    margin-bottom: 1.25rem;
  }
  .filters {
    position: sticky;
    top: 0;
    background: var(--bg);
    padding: 0.4rem 0 0.6rem;
    z-index: 2;
  }
  .chips {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    margin-top: 0.5rem;
    scrollbar-width: none;
  }
  .followed {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.7rem 0.9rem;
    margin-bottom: 1rem;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--card);
    color: inherit;
    text-decoration: none;
  }
  .followed span:first-child {
    display: grid;
    gap: 0.1rem;
  }
  .followed small {
    color: var(--muted);
  }
  .followall {
    margin: -0.2rem 0 0.6rem;
  }
  .seek {
    align-items: center;
    margin: 0 0 0.5rem;
  }
  .seek .lbl {
    flex: none;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .seek button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    white-space: nowrap;
  }
  .seek i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }
  .seek i.kL {
    background: var(--lost);
  }
  .seek i.kF {
    background: var(--found);
  }
  .tags button.scope {
    background: color-mix(in srgb, var(--found) 10%, var(--card));
    border-color: color-mix(in srgb, var(--found) 35%, var(--line));
  }
  .sep {
    flex: 0 0 1px;
    background: var(--line);
  }
  .counthead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0 0 0.5rem;
  }
  .count {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .tools {
    display: flex;
    gap: 0.4rem;
    align-items: center;
  }
  .sortbtn {
    position: relative;
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.25rem;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--card);
    color: var(--muted);
    cursor: pointer;
  }
  .sortbtn.on {
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 50%, var(--line));
  }
  .badge {
    position: absolute;
    top: -6px;
    right: -6px;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 99px;
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 0.7rem;
    font-weight: 700;
    line-height: 18px;
  }
  .tags {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    scrollbar-width: none;
    margin: -0.15rem 0 0.6rem;
  }
  .tags button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.6rem;
    font-size: 0.8rem;
    background: color-mix(in srgb, var(--accent) 10%, var(--card));
    border-color: color-mix(in srgb, var(--accent) 35%, var(--line));
  }
  .tags i {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1px solid rgb(0 0 0 / 0.25);
  }
  .tags span {
    color: var(--muted);
    font-size: 0.7rem;
  }
  .hint {
    color: var(--muted);
    font-size: 0.8rem;
    margin: -0.2rem 0 0.6rem;
  }
  .none {
    text-align: center;
    color: var(--muted);
  }
  .link {
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
    padding: 0;
  }
  .empty {
    text-align: center;
    padding: 1.5rem 0.5rem;
  }
  .empty .row {
    justify-content: center;
    flex-wrap: wrap;
  }
</style>
