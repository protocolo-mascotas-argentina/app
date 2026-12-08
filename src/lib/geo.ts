export function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** 3 decimals = ~100 m, the most MEIDAM-AR exchanges. */
export const round3 = (x: number) => Math.round(x * 1000) / 1000;

export function here(timeout = 10000): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Este navegador no da ubicación'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: round3(p.coords.latitude), lng: round3(p.coords.longitude) }),
      (e) => reject(new Error(e.code === 1 ? 'Permiso de ubicación denegado' : 'No se pudo obtener la ubicación')),
      { enableHighAccuracy: false, timeout, maximumAge: 300000 },
    );
  });
}

export const DAY = 86400000;
/** The phone's own calendar day, YYYY-MM-DD. Not UTC: in Argentina that is already tomorrow from 21:00. */
export const today = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/**
 * Where to draw someone else's case on a map: never the ~100 m point a case carries. The point snaps to the centre of
 * its 0.01° cell (~1 km). With a seed (the case id) it moves to a spot inside the cell fixed by that seed, so cases in
 * one cell don't stack and each dot stays put between visits.
 */
export function blur(lat: number, lng: number, seed?: string): { lat: number; lng: number } {
  const cLat = Math.round(lat * 100) / 100;
  const cLng = Math.round(lng * 100) / 100;
  if (seed == null) return { lat: cLat, lng: cLng };
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  // murmur3 finaliser: plain FNV barely changes for ids that differ only in their last characters (ULIDs do).
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  h >>>= 0;
  return { lat: round3(cLat + ((h & 0xffff) / 0xffff - 0.5) * 0.01), lng: round3(cLng + ((h >>> 16) / 0xffff - 0.5) * 0.01) };
}

/** Radius, in metres, of a circle around a cell centre that holds the whole cell. */
export const BLUR_M = 800;
