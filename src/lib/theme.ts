/**
 * Light, dark or follow the system. The choice lives in settings (IndexedDB) and is mirrored to
 * localStorage so it can be painted synchronously at boot, before settings load.
 * CSS keys off <html data-theme="light|dark">, always set to the resolved theme.
 */
export type Theme = 'system' | 'light' | 'dark';

const KEY = 'mm-theme';
const dark = matchMedia('(prefers-color-scheme: dark)');
let current: Theme = 'system';

function paint() {
  const d = current === 'dark' || (current === 'system' && dark.matches);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
}

dark.addEventListener('change', () => current === 'system' && paint());

export function applyTheme(t: Theme) {
  current = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* private mode: settings still remember it */
  }
  paint();
}

export function bootTheme() {
  let t: string | null = null;
  try {
    t = localStorage.getItem(KEY);
  } catch {
    /* ignore */
  }
  applyTheme(t === 'light' || t === 'dark' ? t : 'system');
}
