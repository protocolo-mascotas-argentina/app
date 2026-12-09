import { describe, expect, it } from 'vitest';
import { addLink, cleanLink, firstUrl, linkLabel, linkTags, sameLinkCases, validLinks, MAX_LINKS } from '../src/lib/links';
import type { PetCase } from '../src/lib/types';

describe('cleanLink', () => {
  it('keeps one canonical form per post', () => {
    expect(cleanLink('https://www.instagram.com/p/Cabc123/?igsh=MWx0Z2x4')).toBe('https://instagram.com/p/Cabc123');
    expect(cleanLink('https://instagram.com/reel/Cxyz/?utm_source=ig_web_copy_link')).toBe('https://instagram.com/reel/Cxyz');
    expect(cleanLink('https://m.facebook.com/groups/123/permalink/456/?mibextid=Nif5oz&ref=share')).toBe('https://facebook.com/groups/123/permalink/456');
    expect(cleanLink('https://web.facebook.com/permalink.php?story_fbid=99&id=11&__cft__=x')).toBe('https://facebook.com/permalink.php?id=11&story_fbid=99');
    expect(cleanLink('https://www.facebook.com/share/p/1AbCdEf/?mibextid=wwXIfr')).toBe('https://facebook.com/share/p/1AbCdEf');
    expect(cleanLink('https://www.tiktok.com/@refugio/video/7311?is_from_webapp=1&sender_device=pc')).toBe('https://tiktok.com/@refugio/video/7311');
    expect(cleanLink('https://vm.tiktok.com/ZMabc/')).toBe('https://vm.tiktok.com/ZMabc'); // short link host kept
    expect(cleanLink('https://m.youtube.com/watch?v=abc&feature=share&si=zz')).toBe('https://youtube.com/watch?v=abc');
    expect(cleanLink('https://twitter.com/user/status/1?s=20&t=abc')).toBe('https://twitter.com/user/status/1');
    expect(cleanLink('http://www.refugio.org.ar/perros/luna?id=4&utm_medium=x&fbclid=y#fotos')).toBe('https://refugio.org.ar/perros/luna?id=4');
  });

  it('finds the address inside shared text and adds https when missing', () => {
    expect(cleanLink('Miren a Luna 🙏 https://www.instagram.com/p/Cabc/?igsh=1 compartan!')).toBe('https://instagram.com/p/Cabc');
    expect(cleanLink('facebook.com/groups/1/posts/2')).toBe('https://facebook.com/groups/1/posts/2');
    expect(firstUrl('(ver https://x.com/a/status/1).')).toBe('https://x.com/a/status/1');
  });

  it('refuses what is not a usable web address', () => {
    for (const bad of ['', 'hola', 'javascript:alert(1)', 'ftp://a.com/x', 'https://user:pw@facebook.com/x', 'https://192.168.0.1/x', 'https://localhost/x', 'https://a.com:8080/x', `https://a.com/${'x'.repeat(200)}`]) {
      expect(cleanLink(bad), bad).toBeNull();
    }
  });

  it('is idempotent', () => {
    for (const raw of ['https://www.facebook.com/photo.php?fbid=1&set=a.2&type=3', 'https://refugio.org/a/b/?q=1&utm_x=2', 'https://instagram.com/p/C%C3%B1/']) {
      const once = cleanLink(raw)!;
      expect(cleanLink(once)).toBe(once);
      expect(validLinks([once])).toBe(true);
    }
  });
});

describe('link lists', () => {
  it('adds clean, once, up to the cap', () => {
    let list: string[] = [];
    for (let i = 0; i < MAX_LINKS; i++) list = addLink(list, `https://instagram.com/p/C${i}/?igsh=x`).list;
    expect(list).toHaveLength(MAX_LINKS);
    expect(addLink(list, 'https://tiktok.com/@a/video/1').error).toMatch(/Hasta/);
    expect(addLink(['https://instagram.com/p/C0'], 'https://www.instagram.com/p/C0/').error).toMatch(/ya está/);
    expect(addLink([], 'nada').error).toBeTruthy();
  });

  it('labels and tags by platform, other sites last', () => {
    expect(linkLabel('https://facebook.com/x')).toBe('Facebook');
    expect(linkLabel('https://refugio.org.ar/x')).toBe('refugio.org.ar');
    expect(linkTags({ links: ['https://refugio.org/a', 'https://instagram.com/p/1', 'https://instagram.com/p/2', 'https://fb.watch/z'] })).toEqual(['IG', 'FB', '🔗']);
  });

  it('flags same-kind cases carrying the same post as possible duplicates', () => {
    const fb = 'https://facebook.com/groups/1/posts/2';
    const c = (id: string, kind: PetCase['kind'], links: string[] | null) => ({ id, kind, links });
    const all = [c('a', 'L', [fb]), c('b', 'L', ['https://instagram.com/p/1', fb]), c('d', 'F', [fb]), c('e', 'L', null)];
    expect(sameLinkCases(all[0], all).map((x) => x.id)).toEqual(['b']);
    expect(sameLinkCases(all[2], all)).toEqual([]); // a found case with the owner's post is no duplicate
    expect(sameLinkCases(all[3], all)).toEqual([]);
  });
});
