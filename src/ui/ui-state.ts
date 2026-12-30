// Interface-only state: what is typed in search, which chips are on, which tab sits under an open screen.
// Nothing here is stored. Everything resets whenever the app leaves the unlocked phase.
import { signal, effect, computed } from '@preact/signals';
import { phase } from '../app/store';
import { route, type Route } from '../app/router';

export const searchText = signal('');
export const selectedTags = signal<string[]>([]);
export const favoritesOnly = signal(false);
/** Name to prefill in "New person" (from the "Add "{query}" as a new person" button). */
export const seedName = signal('');

export type Tab = 'people' | 'today' | 'settings';
export const isTabRoute = (r: Route): boolean =>
  r.name === 'people' || r.name === 'today' || (r.name === 'settings' && r.section === 'root');

/** The tab that is shown, or that sits underneath the open screen. */
export const currentTab = signal<Tab>('people');
/** The person screen that stays underneath forms opened from it. */
export const underPerson = signal<string | null>(null);

/** A person being deleted: their screens keep showing them until the route has moved on. */
export const closingPerson = signal<string | null>(null);

/** A stable string for the current route, so effects do not re-run when the same hash is parsed again. */
export const routeKey = computed(() => JSON.stringify(route.value));

effect(() => {
  const r = route.value;
  if (r.name === 'people' || r.name === 'today' || r.name === 'settings') currentTab.value = r.name;
  if (isTabRoute(r) || r.name === 'settings') {
    underPerson.value = null;
    closingPerson.value = null;
  }
  else if (r.name === 'person') underPerson.value = r.id;
});

export function resetUi(): void {
  searchText.value = '';
  selectedTags.value = [];
  favoritesOnly.value = false;
  seedName.value = '';
  underPerson.value = null;
  currentTab.value = 'people';
}

effect(() => {
  if (phase.value !== 'unlocked') resetUi();
});

/** Show People filtered by one tag (tag chips on a person, "Show people" on the Tags page). */
export function filterByTag(tag: string): void {
  searchText.value = '';
  favoritesOnly.value = false;
  selectedTags.value = [tag];
}

// ---------------------------------------------------------------- Escape and Back for things that float

type Handler = () => void;
const escStack: Handler[] = [];

/** Register the handler for Escape. The most recently opened layer wins. Returns the unregister function. */
export function onEscape(h: Handler): () => void {
  escStack.push(h);
  return () => {
    const i = escStack.lastIndexOf(h);
    if (i >= 0) escStack.splice(i, 1);
  };
}

/** Run the top Escape handler. Returns false when nothing is open. */
export function runEscape(): boolean {
  const h = escStack[escStack.length - 1];
  if (!h) return false;
  h();
  return true;
}

/**
 * Lets the browser's Back close a sheet, dialog or dirty form instead of leaving the screen.
 * It pushes one history entry with the same address; Back pops it and calls `onBack`.
 * `release()` removes that entry again when the thing closes some other way, and resolves once history has settled,
 * so the caller can navigate afterwards.
 */
let holdSeq = 0;
const holdOf = (state: unknown): number => (state as { hold?: number } | null)?.hold ?? 0;

export function holdBack(onBack: Handler): { release: () => Promise<void>; drop: () => void } {
  let active = true;
  const id = ++holdSeq;
  const depth = (history.state as { d?: number } | null)?.d ?? 0;
  history.pushState({ d: depth, hold: id }, '');
  // Holds nest (a dialog over a dirty form). This one is gone only when history is below its own entry.
  const listener = (e: PopStateEvent) => {
    if (!active || holdOf(e.state) >= id) return;
    active = false;
    removeEventListener('popstate', listener);
    onBack();
  };
  addEventListener('popstate', listener);
  return {
    release: () => {
      if (!active) return Promise.resolve();
      active = false;
      removeEventListener('popstate', listener);
      if (holdOf(history.state) !== id) return Promise.resolve(); // history already moved on without us
      return new Promise<void>((resolve) => {
        const done = () => {
          removeEventListener('popstate', done);
          clearTimeout(timer);
          resolve();
        };
        const timer = window.setTimeout(done, 400);
        addEventListener('popstate', done);
        history.back();
      });
    },
    /** Forget the entry without touching history (the app locked and reset the route). */
    drop: () => {
      active = false;
      removeEventListener('popstate', listener);
    },
  };
}
