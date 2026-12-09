import { describe, expect, it } from 'vitest';
import { canReport, sightingDocument, SEND_DAYS } from '../src/lib/sightings';
import { signedMessage } from '../src/lib/publish';
import type { PetCase } from '../src/lib/types';

const NOW = Date.parse('2026-12-09T15:00:00Z');
const DAY = 86400000;

const seen = (o: Partial<PetCase> = {}): PetCase => ({
  id: '01JAAAAAAAAAAAAAAAAAAAAAAA', kind: 'S', st: 'A', sp: 'D', name: null, sex: 'U', size: 3, coat: 1, pat: null,
  colors: ['#8B4513'], breed: null, desc: 'Suelta en la plaza', date: '2026-12-08',
  state: 'Buenos Aires', city: 'La Plata', zone: 'Plaza Moreno', lat: -34.921, lng: -57.954,
  photo: new Uint8Array([1, 2, 3]), pd: null, photoUrl: null, hd: null, hdd: null, hdUrl: null, ph: null, contact: 'IG @ana',
  url: null, v: 1, t: NOW, exp: NOW + 80 * DAY, au: 'me', sig: null, collar: 'Y', collarHex: '#FF0000',
  hops: 0, src: 'me', mine: 1, watch: 0, rx: 0, ...o,
});

describe('seen cases to misionmascota.org', () => {
  it('sends only my own open seen cases with a photo, a place and a recent date', () => {
    expect(canReport(seen(), NOW)).toBe(true);
    expect(canReport(seen({ kind: 'L' }), NOW)).toBe(false);
    expect(canReport(seen({ kind: 'F' }), NOW)).toBe(false);
    expect(canReport(seen({ mine: 0, src: 'peer' }), NOW)).toBe(false);
    expect(canReport(seen({ src: 'mm' }), NOW)).toBe(false);
    expect(canReport(seen({ st: 'R' }), NOW)).toBe(false);
    expect(canReport(seen({ exp: NOW - 1 }), NOW)).toBe(false);
    expect(canReport(seen({ photo: null }), NOW)).toBe(false);
    expect(canReport(seen({ lat: null, lng: null, city: null }), NOW)).toBe(false);
    expect(canReport(seen({ lat: null, lng: null }), NOW)).toBe(true); // a locality is enough
    expect(canReport(seen({ date: new Date(NOW - (SEND_DAYS + 1) * DAY).toISOString().slice(0, 10) }), NOW)).toBe(false);
  });

  it('carries the case and the collar colour, never the contact', () => {
    const doc = sightingDocument(seen());
    expect(doc).toMatchObject({ id: '01JAAAAAAAAAAAAAAAAAAAAAAA', kind: 'S', sp: 'D', sex: 'U', city: 'La Plata', collarHex: '#FF0000' });
    expect(doc).not.toHaveProperty('contact');
    expect(doc).not.toHaveProperty('name');
    expect(sightingDocument(seen({ collar: 'N' }))).not.toHaveProperty('collarHex');
  });

  it('signs the way the site checks it', () => {
    expect(signedMessage('sighting', 'K', 5, ['abc', 'd1,d2'])).toBe('mm-app-case/1\nsighting\nK\n5\nabc\nd1,d2');
  });
});
