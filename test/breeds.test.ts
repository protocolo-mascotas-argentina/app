import { describe, expect, it } from 'vitest';
import { BREEDS, breedIdOf, breedSpecies, resolveBreed } from '../src/lib/breeds';

describe('breed catalogue', () => {
  it('keeps every code unique and inside its species range', () => {
    expect(new Set(BREEDS.map((b) => b.id)).size).toBe(BREEDS.length);
    for (const b of BREEDS) expect(breedSpecies(b.id)).toBe(b.sp);
    expect(breedSpecies(0)).toBeNull();
    expect(breedSpecies(1000)).toBeNull();
    expect(breedSpecies(10001)).toBeNull();
    expect(breedSpecies(172.5)).toBeNull();
    expect(breedSpecies('172')).toBeNull();
  });

  it('resolves free text through aliases, accents and case aside', () => {
    expect(resolveBreed('D', 'Caniche')).toBe(172);
    expect(resolveBreed('D', 'caniche toy blanco')).toBe(172);
    expect(resolveBreed('D', 'POODLE')).toBe(172);
    expect(resolveBreed('D', 'Ovejero Alemán')).toBe(166);
    expect(resolveBreed('D', 'golden retriever')).toBe(111);
    expect(resolveBreed('D', 'Pit bull')).toBe(9001);
    expect(resolveBreed('C', 'siamés')).toBe(20001);
  });

  it('gives no code to mixes, hedges, two breeds or another species', () => {
    for (const t of ['Mestizo', 'mestiza', 'cruza de labrador', 'labrador x ovejero', 'tipo caniche', 'parecido a beagle',
      'común europeo', 'callejero', 'labrador y caniche', 'no sé', '', null]) expect(resolveBreed('D', t)).toBeNull();
    expect(resolveBreed('C', 'Común europeo')).toBeNull();
    expect(resolveBreed('C', 'labrador')).toBeNull();
    expect(resolveBreed('D', 'siamés')).toBeNull();
  });

  it('prefers the signed code, and ignores one of another species', () => {
    expect(breedIdOf({ sp: 'D', breed: 'labrador', bid: 172 })).toBe(172);
    expect(breedIdOf({ sp: 'D', breed: 'labrador', bid: null })).toBe(122);
    expect(breedIdOf({ sp: 'D', breed: 'labrador', bid: 20001 })).toBeNull();
  });
});
