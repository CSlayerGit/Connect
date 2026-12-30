// Non-sensitive, per-device preferences. Kept in localStorage so they are readable before unlock.
import { signal, effect } from '@preact/signals';
import type { SortKey } from '../lib/search';

export type Theme = 'system' | 'light' | 'dark';
export const AUTO_LOCK_CHOICES = [1, 5, 15, 60, 0] as const; // minutes; 0 = only when the app is closed

function read<T extends string | number>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    const hit = allowed.find((a) => String(a) === raw);
    return hit === undefined ? fallback : hit;
  } catch {
    return fallback;
  }
}

function persisted<T extends string | number>(key: string, allowed: readonly T[], fallback: T) {
  const s = signal<T>(read(key, allowed, fallback));
  effect(() => {
    try {
      localStorage.setItem(key, String(s.value));
    } catch { /* private mode */ }
  });
  return s;
}

export const theme = persisted<Theme>('connect.theme', ['system', 'light', 'dark'], 'system');
export const autoLockMin = persisted<number>('connect.autoLockMin', AUTO_LOCK_CHOICES, 5);
export const sortKey = persisted<SortKey>('connect.sort', ['name', 'added', 'contacted'], 'name');

/** Call once at startup, before the first render. */
export function applyTheme(): void {
  effect(() => {
    if (theme.value === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme.value;
  });
}
