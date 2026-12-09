<script lang="ts" module>
  import type { Kind } from '../lib/types';

  /** One thing to draw. With radius, a circle of that many metres (an area); without, a dot. */
  export interface Spot {
    id: string;
    lat: number;
    lng: number;
    kind: Kind;
    radius?: number;
    mine?: boolean;
    title?: string;
    sub?: string;
    href?: string;
  }
</script>

<script lang="ts">
  import type * as Leaflet from 'leaflet';
  import { untrack } from 'svelte';
  import { app } from '../lib/app.svelte';
  import { round3 } from '../lib/geo';
  import { ARGENTINA, kindColor, leaflet, makeMap, type L } from '../lib/map';

  let {
    spots = [],
    view = null,
    pick = null,
    onpick,
    ring = 0,
    height = '220px',
    label = 'Mapa',
  }: {
    spots?: Spot[];
    /** Where to start; without it the map fits the spots, the picked point, or all of Argentina. */
    view?: { lat: number; lng: number; zoom: number } | null;
    /** Picked point, drawn as a dot. With onpick, tapping the map picks a new one (3 decimals, like any case). */
    pick?: { lat: number; lng: number } | null;
    onpick?: (p: { lat: number; lng: number }) => void;
    /** Metres around the picked point to draw as a circle; the map keeps the whole circle in view. */
    ring?: number;
    height?: string;
    label?: string;
  } = $props();

  let el: HTMLDivElement;
  let lib = $state.raw<L | null>(null);
  let map = $state.raw<Leaflet.Map | null>(null);
  let failed = $state(false);

  $effect(() => {
    let alive = true;
    let m: Leaflet.Map | undefined;
    let ro: ResizeObserver | undefined;
    const tiles = app.settings.mapTiles; // read here so switching it in Ajustes redraws the map
    leaflet().then(
      (L) => {
        if (!alive) return;
        m = makeMap(L, el, tiles);
        const [v, s, p] = untrack(() => [view, spots, pick] as const);
        if (v) m.setView([v.lat, v.lng], v.zoom);
        else if (p) m.setView([p.lat, p.lng], 15);
        else if (s.length === 1) m.setView([s[0].lat, s[0].lng], 14);
        else if (s.length) m.fitBounds(L.latLngBounds(s.map((x) => [x.lat, x.lng])), { padding: [24, 24], maxZoom: 14 });
        else m.setView([ARGENTINA.lat, ARGENTINA.lng], ARGENTINA.zoom);
        // Leaflet only follows window resizes; a map in a box that opens or changes size needs telling.
        ro = new ResizeObserver(() => m?.invalidateSize());
        ro.observe(el);
        lib = L;
        map = m;
      },
      () => alive && (failed = true),
    );
    return () => {
      alive = false;
      ro?.disconnect();
      m?.remove();
      map = null;
    };
  });

  function popup(s: Spot): HTMLElement {
    // Built from DOM nodes, not HTML strings: titles come from other people's cases.
    const box = document.createElement('div');
    box.className = 'mm-pop';
    const b = box.appendChild(document.createElement('strong'));
    b.textContent = s.title ?? '';
    if (s.sub) box.appendChild(document.createElement('span')).textContent = s.sub;
    if (s.href) {
      const a = box.appendChild(document.createElement('a'));
      a.href = s.href;
      a.textContent = 'Ver caso ›';
    }
    return box;
  }

  $effect(() => {
    const L = lib;
    if (!L || !map) return;
    const layer = L.featureGroup().addTo(map);
    for (const s of spots) {
      const color = kindColor(s.kind);
      const mark = s.radius
        ? L.circle([s.lat, s.lng], { radius: s.radius, color, weight: 2, fillColor: color, fillOpacity: 0.2 })
        : L.circleMarker([s.lat, s.lng], {
            radius: s.mine ? 9 : 7,
            color: s.mine ? '#ffffff' : color,
            weight: 2,
            fillColor: color,
            fillOpacity: 0.85,
          });
      if (s.title) mark.bindPopup(() => popup(s));
      mark.addTo(layer);
    }
    return () => void layer.remove();
  });

  $effect(() => {
    const m = map;
    if (!m || !onpick) return;
    const pickAt = (e: Leaflet.LeafletMouseEvent) => onpick({ lat: round3(e.latlng.lat), lng: round3(e.latlng.lng) });
    m.on('click', pickAt);
    return () => void m.off('click', pickAt);
  });

  $effect(() => {
    const L = lib;
    const m = map;
    if (!L || !m || !pick) return;
    const at = L.latLng(pick.lat, pick.lng);
    const color = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    // Not interactive: taps on the circle reach the map, so the point can be moved anywhere inside it too.
    const circle = ring > 0 ? L.circle(at, { radius: ring, color, weight: 2, fillColor: color, fillOpacity: 0.12, interactive: false }).addTo(m) : null;
    const dot = L.circleMarker(at, { radius: 9, color: '#ffffff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(m);
    if (circle) m.fitBounds(circle.getBounds(), { padding: [16, 16], animate: false });
    // A point set from outside (e.g. "Usar mi ubicación") may be off screen.
    else if (!m.getBounds().contains(at)) m.setView(at, Math.max(m.getZoom(), 15));
    return () => {
      dot.remove();
      circle?.remove();
    };
  });
</script>

<div class="wrap" style:height>
  <div class="map" bind:this={el} role="region" aria-label={label}></div>
  {#if failed}
    <p class="note">No se pudo cargar el mapa.</p>
  {:else if !app.settings.mapTiles}
    <p class="note">Fondo del mapa apagado en Ajustes.</p>
  {:else if !app.online}
    <p class="note">Sin conexión: solo se ven las partes del mapa que ya se vieron.</p>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid var(--line);
    background: var(--soft);
  }
  .map {
    position: absolute;
    inset: 0;
    z-index: 0; /* keeps Leaflet's panes (z-index up to 1000) under the nav and toasts */
  }
  .note {
    position: absolute;
    top: 0.5rem;
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: calc(100% - 6rem);
    margin: 0;
    padding: 0.3rem 0.6rem;
    border-radius: 99px;
    background: var(--card);
    color: var(--text);
    font-size: 0.78rem;
    box-shadow: 0 2px 8px rgb(0 0 0 / 0.15);
    z-index: 1;
    pointer-events: none;
  }
  .map :global(.leaflet-popup-content-wrapper),
  .map :global(.leaflet-popup-tip) {
    background: var(--card);
    color: var(--text);
  }
  .map :global(.mm-pop) {
    display: grid;
    gap: 0.2rem;
    font: inherit;
    font-size: 0.9rem;
  }
  .map :global(.mm-pop span) {
    color: var(--muted);
    font-size: 0.82rem;
  }
  .map :global(.mm-pop a) {
    color: var(--accent);
    font-weight: 600;
  }
  /* OSM tiles are light only: invert them on dark backgrounds, turning the hues back so water stays blue. */
  :global([data-theme='dark']) .map :global(.leaflet-tile-pane) {
    filter: invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.9);
  }
  :global([data-theme='dark']) .map :global(.leaflet-control-zoom a),
  :global([data-theme='dark']) .map :global(.leaflet-control-attribution) {
    background: var(--card);
    color: var(--text);
  }
  :global([data-theme='dark']) .map :global(.leaflet-control-attribution a) {
    color: var(--accent);
  }
</style>
