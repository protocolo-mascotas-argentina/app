/**
 * Links from the app to misionmascota.org carry `from=app` and `return=<this screen>`, so the
 * site can offer "volver a la app" back to the exact screen. Other hosts are left untouched.
 */
const SITE_HOSTS = new Set(['misionmascota.org', 'www.misionmascota.org']);

export function siteLink(url: string, here: string = location.href): string {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return url;
  }
  if (target.protocol !== 'https:' || !SITE_HOSTS.has(target.hostname)) return url;
  target.searchParams.set('from', 'app');
  target.searchParams.set('return', here);
  return target.toString();
}
