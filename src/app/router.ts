// Hash router. Routes carry ids only, never names or other personal data.
import { signal } from '@preact/signals';

export type Route =
  | { name: 'people' }
  | { name: 'today' }
  | { name: 'settings'; section: 'root' | 'security' | 'sync' | 'data' | 'tags' | 'about' }
  | { name: 'person'; id: string }
  | { name: 'person-new' }
  | { name: 'person-edit'; id: string }
  | { name: 'entry-new'; personId: string | null }
  | { name: 'entry-edit'; id: string }
  | { name: 'import' };

const SECTIONS = ['security', 'sync', 'data', 'tags', 'about'] as const;

export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const seg = path.split('/').filter(Boolean);
  const q = new URLSearchParams(query);
  if (seg[0] === 'today') return { name: 'today' };
  if (seg[0] === 'settings') {
    const s = SECTIONS.find((x) => x === seg[1]);
    return { name: 'settings', section: s ?? 'root' };
  }
  if (seg[0] === 'new') return { name: 'person-new' };
  if (seg[0] === 'import') return { name: 'import' };
  if (seg[0] === 'p' && seg[1]) return seg[2] === 'edit' ? { name: 'person-edit', id: seg[1] } : { name: 'person', id: seg[1] };
  if (seg[0] === 'entry' && seg[1] === 'new') return { name: 'entry-new', personId: q.get('p') };
  if (seg[0] === 'entry' && seg[1]) return { name: 'entry-edit', id: seg[1] };
  return { name: 'people' };
}

export const route = signal<Route>(parseRoute(location.hash));

// `depth` = how many screens were pushed inside the app. It rides in history.state so Back/Forward keep it right.
let depth = (history.state as { d?: number } | null)?.d ?? 0;

addEventListener('popstate', (e) => {
  depth = (e.state as { d?: number } | null)?.d ?? 0;
  route.value = parseRoute(location.hash);
});
addEventListener('hashchange', () => {
  route.value = parseRoute(location.hash); // the owner edited the address bar
});

/** Open a screen, e.g. go('#/p/<id>'). `replace` swaps the current entry (tab switches, after saving a form). */
export function go(hash: string, replace = false): void {
  if (replace) history.replaceState({ d: depth }, '', hash);
  else history.pushState({ d: ++depth }, '', hash);
  route.value = parseRoute(hash);
}

/** Close the current screen. Uses the fallback when there is nothing to go back to (deep link, reload). */
export function back(fallback = '#/'): void {
  if (depth > 0) history.back();
  else go(fallback, true);
}

/** Called on lock so the next unlock starts at People. */
export function resetRoute(): void {
  depth = 0;
  history.replaceState({ d: 0 }, '', '#/');
  route.value = { name: 'people' };
}
