import { describe, expect, it } from 'vitest';
import { asksAbout, beatExp, dueCases, HB_EVERY, HB_KEEP, isDue, nextAsk, notice, wording } from '../src/lib/heartbeat';
import type { PetCase } from '../src/lib/types';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

const base = (o: Partial<PetCase> = {}): PetCase => ({
  id: '01JAAAAAAAAAAAAAAAAAAAAAAA', kind: 'L', st: 'A', sp: 'D', name: 'Toby', sex: 'M', size: 3, coat: 1, pat: null,
  colors: [], breed: null, desc: null, date: '2027-01-01', state: null, city: null, zone: null, lat: null, lng: null,
  photo: null, pd: null, photoUrl: null, hd: null, hdd: null, hdUrl: null, ph: null, contact: null,
  url: null, v: 1, t: NOW - 8 * DAY, exp: NOW + 60 * DAY, au: 'me', sig: null,
  hops: 0, src: 'me', mine: 1, watch: 0, rx: 0, ...o,
});

describe('weekly heartbeat', () => {
  it('asks only about my own open lost and found cases', () => {
    expect(asksAbout(base())).toBe(true);
    expect(asksAbout(base({ kind: 'F' }))).toBe(true);
    expect(asksAbout(base({ kind: 'S' }))).toBe(false);
    expect(asksAbout(base({ st: 'R' }))).toBe(false);
    expect(asksAbout(base({ st: 'I' }))).toBe(false);
    expect(asksAbout(base({ mine: 0, src: 'peer' }))).toBe(false);
    expect(asksAbout(base({ src: 'mm' }))).toBe(false);
  });

  it('is due a week after the last signed change', () => {
    expect(isDue(base({ t: NOW - HB_EVERY }), NOW)).toBe(true);
    expect(isDue(base({ t: NOW - HB_EVERY + 1 }), NOW)).toBe(false);
    expect(nextAsk(base({ t: NOW }))).toBe(NOW + HB_EVERY);
  });

  it('pushes the expiry forward and never shortens it', () => {
    expect(beatExp(base({ exp: NOW + 2 * DAY }), NOW)).toBe(NOW + HB_KEEP);
    expect(beatExp(base({ exp: NOW - 10 * DAY }), NOW)).toBe(NOW + HB_KEEP); // a case that stopped travelling comes back
    expect(beatExp(base({ exp: NOW + 80 * DAY }), NOW)).toBe(NOW + 80 * DAY);
  });

  it('notifies each due case at most once a week, oldest first', () => {
    const a = base({ id: 'A', t: NOW - 20 * DAY });
    const b = base({ id: 'B', t: NOW - 9 * DAY });
    const fresh = base({ id: 'C', t: NOW - DAY });
    const closed = base({ id: 'D', st: 'R', t: NOW - 30 * DAY });
    expect(dueCases([b, fresh, a, closed], {}, NOW).map((c) => c.id)).toEqual(['A', 'B']);
    expect(dueCases([a, b], { A: NOW - 2 * DAY }, NOW).map((c) => c.id)).toEqual(['B']);
    expect(dueCases([a, b], { A: NOW - HB_EVERY }, NOW).map((c) => c.id)).toEqual(['A', 'B']);
  });

  it('words the question per kind', () => {
    expect(wording(base()).question).toBe('¿Seguís buscando a Toby?');
    expect(wording(base({ name: null, sp: 'C' })).question).toBe('¿Seguís buscando a tu gato?');
    expect(wording(base({ kind: 'F', name: null })).question).toBe('¿Seguís cuidando al perro que encontraste?');
    expect(wording(base({ kind: 'F', name: 'Negrita' })).question).toBe('¿Seguís cuidando a Negrita?');
  });

  it('titles the reunion confirmation per kind', () => {
    expect(wording(base()).title).toBe('Toby volvió a casa');
    expect(wording(base({ name: null, sp: 'C' })).title).toBe('Tu gato volvió a casa');
    expect(wording(base({ kind: 'F', name: null })).title).toBe('El perro que encontraste volvió con su familia');
    expect(wording(base({ kind: 'F', name: 'Negrita' })).title).toBe('Negrita volvió con su familia');
  });

  it('titles the give-up confirmation per kind', () => {
    expect(wording(base()).giveUpTitle).toBe('¿Dejaste de buscar a Toby?');
    expect(wording(base({ kind: 'F', name: null })).giveUpTitle).toBe('¿Ya no estás cuidando al perro que encontraste?');
  });

  it('opens the case on tap and answers from its buttons', () => {
    const n = notice(base());
    expect(n.opts.tag).toBe('latido:01JAAAAAAAAAAAAAAAAAAAAAAA');
    expect(n.opts.data.url).toBe('./#/caso/01JAAAAAAAAAAAAAAAAAAAAAAA?latido=1');
    expect(n.opts.data.actions.sigo).toContain('latido=sigo');
    expect(n.opts.actions.map((x) => x.title)).toEqual(['Sigo buscando', '¡Apareció!']);
  });
});
