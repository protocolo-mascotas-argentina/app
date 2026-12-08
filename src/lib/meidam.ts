import type { PetCase } from './types';
import { breedIdOf } from './breeds';

/** Exports a case as a MEIDAM-AR 0.3.0 document (plus breed_id, from the draft annex docs/meidam-breed-id.md), the open format other platforms read. No contact data, by the standard. */
export function toMeidam(c: PetCase, origin = location.origin + location.pathname) {
  const key = c.kind === 'L' ? 'lost_pet' : c.kind === 'F' ? 'found_pet' : 'seen_pet';
  const at = c.kind === 'L' ? 'lost_at' : c.kind === 'F' ? 'found_at' : 'seen_at';
  const drop = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));
  return {
    meidam_version: '0.3.0',
    pet: drop({
      species: c.sp, name: c.name, gender: c.sex, breed: c.breed, breed_id: breedIdOf(c), size: c.size, coat_length: c.coat,
      coat_pattern: c.pat, coat_color_1: c.colors[0], coat_color_2: c.colors[1], coat_color_3: c.colors[2],
      date_of_birth: c.dob, is_exact_dob: c.dob ? false : undefined, is_neutered: c.neu,
      eyes_color: c.eyes, eyes_color_2: c.eyes2, tail_length: c.tail,
      collar: c.collar, collar_color: c.kind === 'S' ? c.collarHex : undefined, idtag: c.idtag,
      description: c.desc,
      photos: c.photoUrl ? [{ url: c.photoUrl }] : undefined,
    }),
    [key]: drop({
      status: c.st,
      [at]: c.date,
      reported_at: new Date(c.t).toISOString().slice(0, 10),
      location: drop({ country: 'AR', state: c.state, city: c.city, zone: c.zone, lat: c.lat, lng: c.lng }),
      origin: c.url && c.id.startsWith('mm:')
        ? { publisher: new URL(c.url).hostname, id: c.id.replace(/^mm:/, ''), url: c.url }
        : { publisher: new URL(origin).hostname, id: c.id, url: `${origin}#/caso/${c.id}` },
    }),
  };
}
