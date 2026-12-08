<script lang="ts">
  import MapBox, { type Spot } from '../components/MapBox.svelte';
  import { app, caseById } from '../lib/app.svelte';
  import { blur } from '../lib/geo';
  import { route } from '../lib/router.svelte';
  import { KIND, KIND_TAG, SPECIES } from '../lib/vocab';
  import type { Kind, PetCase, Species } from '../lib/types';

  let kind = $state<Kind | ''>('');
  let sp = $state<Species | ''>('');

  // Others' cases show only their ~1 km cell; your own cases show where you put them.
  const where = (c: PetCase) => (c.mine ? { lat: c.lat!, lng: c.lng! } : blur(c.lat!, c.lng!, c.id));

  const active = $derived(app.cases.filter((c) => c.st === 'A' && (!kind || c.kind === kind) && (!sp || c.sp === sp)));
  const placed = $derived(active.filter((c) => c.lat != null && c.lng != null));
  const spots = $derived<Spot[]>(
    placed.map((c) => ({
      id: c.id,
      ...where(c),
      kind: c.kind,
      mine: !!c.mine,
      title: c.name || SPECIES[c.sp],
      sub: [KIND_TAG[c.kind], new Date(c.date + 'T12:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }), c.zone || c.city]
        .filter(Boolean)
        .join(' · '),
      href: `#/caso/${encodeURIComponent(c.id)}`,
    })),
  );

  // #/mapa?c=<id> opens centred on that case (from the case page).
  const focus = $derived.by(() => {
    const c = caseById(route.query.get('c') ?? '');
    return c?.lat != null && c.lng != null ? { ...where(c), zoom: 15 } : null;
  });
  // Without a case to focus, start at the area chosen in Ajustes, if it has a point.
  const start = $derived(
    focus ?? (app.settings.area.mode === 'radius' && app.settings.area.lat != null && app.settings.area.lng != null
      ? { lat: app.settings.area.lat, lng: app.settings.area.lng, zoom: 12 }
      : null),
  );
</script>

<header class="bar">
  <h1>Mapa</h1>
  {#if !app.online}<span class="pill">Sin conexión</span>{/if}
</header>

<div class="chips" role="group" aria-label="Filtrar">
  <button class:on={kind === ''} onclick={() => (kind = '')}>Todos</button>
  {#each ['L', 'F', 'S'] as const as k}
    <button class:on={kind === k} onclick={() => (kind = kind === k ? '' : k)}><i class="k{k}"></i>{KIND[k]}s</button>
  {/each}
  <span class="sep"></span>
  <button class:on={sp === 'D'} onclick={() => (sp = sp === 'D' ? '' : 'D')}>Perros</button>
  <button class:on={sp === 'C'} onclick={() => (sp = sp === 'C' ? '' : 'C')}>Gatos</button>
</div>

{#key route.query.get('c')}
  <MapBox {spots} view={start} height="calc(100dvh - 12.5rem - env(safe-area-inset-bottom))" label="Mapa de casos activos" />
{/key}

<p class="help">
  {placed.length} caso{placed.length === 1 ? '' : 's'} en el mapa{active.length > placed.length ? ` · ${active.length - placed.length} sin ubicación no aparecen` : ''}.
  Los casos de otros se ven con ~1 km de margen.
</p>

<style>
  .chips {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    margin: 0.2rem 0 0.6rem;
    scrollbar-width: none;
  }
  .chips i {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    margin-right: 0.3rem;
    vertical-align: 0;
  }
  .kL {
    background: var(--lost);
  }
  .kF {
    background: var(--found);
  }
  .kS {
    background: var(--seen);
  }
  .sep {
    flex: 0 0 1px;
    background: var(--line);
  }
  .help {
    margin: 0.5rem 0 0;
  }
</style>
