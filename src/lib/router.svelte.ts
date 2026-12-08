/** Hash router: works on any static host and inside the installed app, no server rewrites. */
function parse() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] ?? '', arg: parts[1] ?? '', query: new URLSearchParams(query) };
}

export const route = $state(parse());

addEventListener('hashchange', () => {
  Object.assign(route, parse());
  window.scrollTo(0, 0);
});

export const go = (path: string) => (location.hash = '#/' + path.replace(/^\//, ''));
export const back = () => (history.length > 1 ? history.back() : go(''));
