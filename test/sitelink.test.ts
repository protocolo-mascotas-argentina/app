import { describe, expect, it } from 'vitest';
import { siteLink } from '../src/lib/sitelink';

const HERE = 'https://app.misionmascota.org/#/case/01ABC';

describe('siteLink', () => {
  it('tags site links with the way back to this screen', () => {
    const out = new URL(siteLink('https://misionmascota.org/mascota/ficha/12', HERE));
    expect(out.pathname).toBe('/mascota/ficha/12');
    expect(out.searchParams.get('from')).toBe('app');
    expect(out.searchParams.get('return')).toBe(HERE);
  });

  it('keeps the query and hash the site link already had', () => {
    const out = new URL(siteLink('https://misionmascota.org/x?a=1#top', HERE));
    expect(out.searchParams.get('a')).toBe('1');
    expect(out.hash).toBe('#top');
  });

  it('leaves other hosts and broken urls alone', () => {
    expect(siteLink('https://instagram.com/luna', HERE)).toBe('https://instagram.com/luna');
    expect(siteLink('http://misionmascota.org/x', HERE)).toBe('http://misionmascota.org/x');
    expect(siteLink('https://misionmascota.org.evil.example/', HERE)).toBe('https://misionmascota.org.evil.example/');
    expect(siteLink('not a url', HERE)).toBe('not a url');
  });
});
