/**
 * Leaflet + OpenStreetMap tiles, loaded only when a map is shown. Tiles come from the network; the service worker
 * keeps the ones already seen so a map viewed before still draws offline. Bulk downloading is against the OSM tile
 * policy (https://operations.osmfoundation.org/policies/tiles/), so nothing is fetched ahead.
 */
import type * as Leaflet from 'leaflet';
import type { Kind } from './types';
import { TILE_URL } from './config';

export type L = typeof Leaflet;
const TILES = TILE_URL;
const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

/** Whole of Argentina, for maps with nothing to show yet. */
export const ARGENTINA = { lat: -38.4, lng: -63.6, zoom: 4 };

let lib: Promise<L> | null = null;
export function leaflet(): Promise<L> {
  return (lib ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(
    ([m]) => ((m as unknown as { default?: L }).default ?? m) as L,
  ));
}

/** tiles off: no background is fetched, the map shows only what is drawn on it. */
export function makeMap(L: L, el: HTMLElement, tiles = true): Leaflet.Map {
  // Canvas draws hundreds of dots fast, and its tolerance widens the tap target of each one past its few pixels.
  const map = L.map(el, { renderer: L.canvas({ tolerance: 10 }), zoomControl: true, attributionControl: true, minZoom: 3, maxZoom: 18 });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  // crossOrigin: CORS responses can be cached by the service worker at their real size (opaque ones count as MBs).
  if (tiles) L.tileLayer(TILES, { maxZoom: 19, crossOrigin: '', attribution: ATTRIBUTION }).addTo(map);
  return map;
}

/** The kind colours from app.css, read at draw time so they follow light and dark mode. */
export function kindColor(k: Kind): string {
  const v = { L: '--lost', F: '--found', S: '--seen' }[k];
  return getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888';
}
