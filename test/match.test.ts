import { describe, expect, it } from 'vitest';
import vectors from './fixtures/petcompare-14.json';
import { ENGINE, REFERENCE_ENGINE, petCompare, radiusKm, score, WEIGHT_SUM, type Criterion } from '../src/lib/match';
import { km } from '../src/lib/geo';
import type { PetCase } from '../src/lib/types';

type Doc = Record<string, any>;

/** A MEIDAM-AR document as a case, only the fields the engine reads. */
function fromDoc(doc: Doc, id: string): PetCase {
  const p = doc.pet;
  const key = ['lost_pet', 'found_pet', 'seen_pet'].find((k) => doc[k])!;
  const kc = doc[key];
  return {
    id, kind: key === 'lost_pet' ? 'L' : key === 'found_pet' ? 'F' : 'S', st: kc.status ?? 'A', sp: p.species,
    name: null, sex: p.gender ?? 'U', size: p.size ?? null, coat: p.coat_length ?? null, pat: p.coat_pattern ?? null,
    colors: [p.coat_color_1, p.coat_color_2, p.coat_color_3].filter(Boolean), breed: p.breed ?? null, desc: null,
    date: kc.lost_at ?? kc.found_at ?? kc.seen_at, state: kc.location?.state ?? null, city: null, zone: null,
    lat: kc.location?.lat ?? null, lng: kc.location?.lng ?? null,
    dob: p.date_of_birth ?? null, neu: p.is_neutered ?? null, eyes: p.eyes_color ?? null, eyes2: p.eyes_color_2 ?? null,
    tail: p.tail_length ?? null, collar: p.collar ?? null, collarHex: p.collar_color ?? null, idtag: p.idtag ?? null,
    photo: null, pd: null, hd: null, hdd: null, photoUrl: null, hdUrl: null, ph: null, contact: null, url: null,
    v: 1, t: 0, exp: 0, au: 'x', sig: null, hops: 0, src: 'peer', mine: 0, watch: 0, rx: 0,
  };
}

describe(`${REFERENCE_ENGINE} reference vectors (MEIDAM-AR Intercambio 0.3.0, annex D)`, () => {
  expect(vectors.engine).toBe(REFERENCE_ENGINE);
  for (const v of vectors.vectors) {
    it(v.name, () => {
      const now = Date.parse(v.at);
      const a = fromDoc(v.left, 'L1'), b = fromDoc(v.right, 'F1');
      const e = v.expected as Doc;
      const R = radiusKm(a.date, now);
      const d = km(a.lat!, a.lng!, b.lat!, b.lng!);
      expect(R).toBe(e.radius_km);
      expect(Math.trunc(d * 10) / 10).toBeCloseTo(e.distance_km, 0);

      const r = petCompare(a, b, d, R, now);
      if (e.excluded_by === 'sexo') {
        expect(r).toBeNull();
        expect(e.applicable_weight).toBe(WEIGHT_SUM);
      } else {
        expect(r).not.toBeNull();
        for (const [k, want] of Object.entries(e.criteria)) {
          if (want == null) expect(r!.criteria[k as Criterion] ?? null).toBeNull();
          else expect(r!.criteria[k as Criterion]).toBeCloseTo(want as number, 4);
        }
        expect(r!.s).toBeCloseTo(e.score, 3);
        expect(r!.wa).toBe(e.applicable_weight);
        expect(r!.pct).toBe(e.percentage);
        const physical = petCompare(a, b, null, null, now)!;
        expect(physical.pct).toBe(e.physical);
        // symmetric
        expect(petCompare(b, a, d, R, now)!.pct).toBe(e.percentage);
      }

      const s = score(a, b, now);
      if (e.preselected) expect(s?.score).toBe(e.percentage);
      else expect(s).toBeNull();
    });
  }
});

describe('preselection', () => {
  const lost = fromDoc(vectors.vectors[0].left, 'L1');
  const found = fromDoc(vectors.vectors[0].right, 'F1');
  const now = Date.parse(vectors.vectors[0].at);

  it('grows the radius with time, from 60 to 1500 km', () => {
    expect(radiusKm('2026-11-15', Date.parse('2026-11-15T00:00:00-03:00'))).toBe(60);
    expect(radiusKm('2026-11-15', Date.parse('2026-12-15T00:00:00-03:00'))).toBe(180);
    expect(radiusKm('2026-11-15', Date.parse('2027-01-15T00:00:00-03:00'))).toBe(300);
    expect(radiusKm('2026-11-15', Date.parse('2030-01-01T00:00:00-03:00'))).toBe(1500);
    expect(radiusKm('2026-11-15', Date.parse('2026-11-01T00:00:00-03:00'))).toBe(60);
  });

  it('falls back to the province without coordinates, with no distance bonus', () => {
    const r = score({ ...lost, lat: null, lng: null }, found, now)!;
    expect(r.km).toBeNull();
    expect(r.reasons).toContain('misma provincia');
    expect(score({ ...lost, lat: null, lng: null }, { ...found, state: 'Córdoba' }, now)).toBeNull();
  });

  it('leaves out traits a misionmascota.org post never carries instead of counting them as missing', () => {
    const mm = { ...found, au: 'misionmascota.org', dob: null, neu: null, eyes: null, collar: null, collarHex: null, idtag: null };
    const local = { ...mm, au: 'x' };
    expect(score(lost, mm, now)!.score).toBeGreaterThan(score(lost, local, now)!.score);
    expect(score(lost, mm, now)!.score).toBe(petCompare(lost, found, km(lost.lat!, lost.lng!, found.lat!, found.lng!), radiusKm(lost.date, now), now,
      ['age', 'neutered', 'eyes_color', 'tail_length', 'collar', 'collar_color', 'idtag'])!.pct);
  });

  it('explains the new traits in Spanish', () => {
    const r = score(lost, found, now)!;
    expect(r.reasons).toEqual(expect.arrayContaining(['mismo color de ojos', 'los dos con collar', 'mismo color de collar', 'los dos castrados', 'misma edad']));
  });
});

describe(`breed_id in ${ENGINE}`, () => {
  const lost = fromDoc(vectors.vectors[0].left, 'L1');
  const found = fromDoc(vectors.vectors[0].right, 'F1');
  const now = Date.parse(vectors.vectors[0].at);
  const d = km(lost.lat!, lost.lng!, found.lat!, found.lng!), R = radiusKm(lost.date, now);
  const plain = petCompare(lost, found, d, R, now)!;

  it('lifts a pair when both name the same breed, by code or by text', () => {
    const r = petCompare({ ...lost, breed: 'Caniche toy' }, { ...found, breed: 'poodle' }, d, R, now)!;
    expect(r.criteria.breed_id).toBe(1);
    expect(r.s).toBeCloseTo(plain.s + 120, 6);
    expect(r.wa).toBe(plain.wa + 120);
    expect(petCompare({ ...lost, bid: 172 }, { ...found, breed: 'caniche' }, d, R, now)!.criteria.breed_id).toBe(1);
    expect(score({ ...lost, breed: 'Caniche' }, { ...found, breed: 'Poodle' }, now)!.reasons).toContain('misma raza');
  });

  it('never sinks a pair on different breeds', () => {
    const r = petCompare({ ...lost, breed: 'Caniche' }, { ...found, breed: 'Labrador' }, d, R, now)!;
    expect(r.criteria.breed_id).toBe(0);
    expect(r.s).toBe(plain.s);
    expect(r.wa).toBe(plain.wa);
    expect(r.pct).toBe(plain.pct);
  });

  it('stays out with a mix or no breed on either side', () => {
    expect(petCompare({ ...lost, breed: 'Mestizo' }, { ...found, breed: 'Mestizo' }, d, R, now)!.criteria.breed_id).toBeNull();
    expect(petCompare({ ...lost, breed: 'Caniche' }, found, d, R, now)!.pct).toBe(plain.pct);
  });

  it('reads misionmascota.org posts from their free text', () => {
    const mm = { ...found, au: 'misionmascota.org', breed: 'French poodle' };
    expect(score({ ...lost, breed: null, bid: 172 }, mm, now)!.reasons).toContain('misma raza');
    expect(score({ ...lost, breed: null, bid: 122 }, mm, now)!.reasons).not.toContain('misma raza');
  });
});

describe('online match document', async () => {
  const { matchDocument } = await import('../src/lib/mm');
  it('sends only what the engine scores, in MEIDAM-AR', () => {
    const c = { ...fromDoc(vectors.vectors[0].left, '01ARZ3NDEKTSV4RRFFQ69G5FAV'), sp: 'C' as const, name: 'Luna', desc: 'tel 1234', colors: ['#FFA500', '#000000'], collarHex: '#FF0000' };
    const d = matchDocument(c) as Doc;
    expect(d.meidam_version).toBe('0.3.0');
    expect(d.pet).toMatchObject({ species: 'C', gender: 'M', size: 3, coat_color_1: '#000000', eyes_color: '#5A3C28', collar: 'Y', idtag: 'N', is_neutered: 'Y', date_of_birth: '2021-03-01' });
    expect(d.pet).not.toHaveProperty('name');
    expect(matchDocument({ ...c, breed: 'Siamés' }).pet).not.toHaveProperty('breed_id'); // not taken by the site yet
    expect(d.pet).not.toHaveProperty('description');
    expect(d.pet).not.toHaveProperty('coat_color_2');
    expect(d.pet).not.toHaveProperty('collar_color'); // lost case: private
    expect(d.lost_pet).toEqual({ lost_at: '2026-11-15', location: { country: 'AR', state: 'Buenos Aires', lat: -34.727, lng: -58.395 } });
  });
});
