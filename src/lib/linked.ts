/**
 * A case published on misionmascota.org from a phone carries the post's address in its signed `url`. The site's own
 * copy of that post (`mm:<id>`, imported) is then the same animal twice: these helpers find it so it can be left out.
 */
import { MM_AUTHOR } from './wire';
import type { PetCase } from './types';

/** The post id in a misionmascota.org post address, or null. */
export function fichaId(url: string | null | undefined): string | null {
  const m = url?.match(/^https:\/\/(?:www\.)?misionmascota\.org\/mascota\/ficha\/(\d+)(?:[/?#]|$)/);
  return m ? m[1] : null;
}

/** Ids of imported posts (`mm:<id>`) that some phone case on this phone already is. */
export function linkedImportIds(cases: Pick<PetCase, 'au' | 'url'>[]): Set<string> {
  const out = new Set<string>();
  for (const c of cases) {
    const id = c.au !== MM_AUTHOR ? fichaId(c.url) : null;
    if (id) out.add(`mm:${id}`);
  }
  return out;
}
