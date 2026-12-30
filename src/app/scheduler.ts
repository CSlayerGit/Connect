// Decides WHEN to sync and when to lock. The sync engine decides HOW.
import { signal } from '@preact/signals';
import type { Unlocked } from '../lib/service';
import type { SyncError, SyncErrorKind } from '../lib/sync';
import { autoLockMin } from './prefs';
import { checkForUpdate } from './sw-client';

export interface SyncView {
  status: 'idle' | 'syncing' | 'offline' | 'error';
  error: SyncErrorKind | null; // set when status is 'error'
  dirty: boolean; // this device holds changes GitHub does not have yet
  lastSyncAt: number | null;
}
export const syncView = signal<SyncView>({ status: 'idle', error: null, dirty: false, lastSyncAt: null });

const EDIT_DEBOUNCE_MS = 2_500;
const PERIODIC_MS = 5 * 60_000;
const OFFLINE_RETRY_MS = 60_000;
const BACKOFF_MS = [30_000, 120_000, 600_000];
/** Errors that need the owner; never retried automatically. */
const NEEDS_OWNER: SyncErrorKind[] = ['auth', 'forbidden', 'repo-missing', 'remote-missing', 'remote-invalid', 'vault-mismatch', 'app-outdated'];

let u: Unlocked | null = null;
let onAutoLock: (() => void) | null = null;
let editTimer: number | undefined;
let retryTimer: number | undefined;
let periodicTimer: number | undefined;
let idleTimer: number | undefined;
let failures = 0;
let lastActive = Date.now();
let hiddenAt: number | null = null;

function publish(patch: Partial<SyncView> = {}): void {
  if (!u) return;
  syncView.value = { ...syncView.value, ...patch, dirty: u.engine.dirty, lastSyncAt: u.engine.lastSyncAt };
}

/** Run a sync now. `overwriteRemote` is only passed from the owner's explicit "Replace GitHub copy" action. */
export async function kick(opts: { overwriteRemote?: boolean } = {}): Promise<void> {
  const mine = u;
  if (!mine) return;
  clearTimeout(editTimer);
  clearTimeout(retryTimer);
  if (!navigator.onLine) {
    publish({ status: 'offline', error: null });
    return;
  }
  publish({ status: 'syncing', error: null });
  try {
    await mine.engine.sync(opts);
    if (u !== mine) return; // locked while the request was in flight
    failures = 0;
    publish({ status: 'idle', error: null });
  } catch (e) {
    if (u !== mine) return;
    const err = e as SyncError;
    if (err.kind === 'offline') {
      publish({ status: 'offline', error: null });
      retryTimer = window.setTimeout(() => void kick(), OFFLINE_RETRY_MS);
    } else if (NEEDS_OWNER.includes(err.kind)) {
      publish({ status: 'error', error: err.kind });
    } else {
      const wait = err.kind === 'rate-limit'
        ? Math.min(Math.max(err.retryAfterSec, 30), 900) * 1000
        : BACKOFF_MS[Math.min(failures++, BACKOFF_MS.length - 1)]!;
      publish({ status: 'error', error: err.kind });
      retryTimer = window.setTimeout(() => void kick(), wait);
    }
  }
}

/** Call after every local edit (the store does this). Batches quick edits into one push. */
export function edited(): void {
  publish();
  clearTimeout(editTimer);
  editTimer = window.setTimeout(() => void kick(), EDIT_DEBOUNCE_MS);
}

const onOnline = () => void kick();
const onOffline = () => publish({ status: 'offline', error: null });
const onActivity = () => { lastActive = Date.now(); };

function lockIfIdle(): boolean {
  const limit = autoLockMin.value * 60_000;
  if (limit === 0 || !u) return false;
  const idleSince = hiddenAt ?? lastActive;
  if (Date.now() - idleSince < limit) return false;
  onAutoLock?.();
  return true;
}

function onVisibility(): void {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    document.documentElement.classList.add('veiled');
    void u?.engine.flush();
    if (u?.engine.dirty) void kick(); // push now; the phone may suspend the app at any moment
    return;
  }
  const locked = lockIfIdle();
  hiddenAt = null;
  lastActive = Date.now();
  document.documentElement.classList.remove('veiled');
  checkForUpdate();
  if (!locked && u && Date.now() - (u.engine.lastSyncAt ?? 0) > 60_000) void kick();
}

/** Begin scheduling for an unlocked vault. `autoLock` is store.lock. */
export function start(unlocked: Unlocked, autoLock: () => void): void {
  stop();
  u = unlocked;
  onAutoLock = autoLock;
  failures = 0;
  lastActive = Date.now();
  hiddenAt = null;
  addEventListener('online', onOnline);
  addEventListener('offline', onOffline);
  addEventListener('pointerdown', onActivity, { passive: true });
  addEventListener('keydown', onActivity, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  periodicTimer = window.setInterval(() => { if (document.visibilityState === 'visible') void kick(); }, PERIODIC_MS);
  idleTimer = window.setInterval(lockIfIdle, 15_000);
  publish({ status: 'idle', error: null });
  void kick();
}

export function stop(): void {
  u = null;
  onAutoLock = null;
  clearTimeout(editTimer);
  clearTimeout(retryTimer);
  clearInterval(periodicTimer);
  clearInterval(idleTimer);
  removeEventListener('online', onOnline);
  removeEventListener('offline', onOffline);
  removeEventListener('pointerdown', onActivity);
  removeEventListener('keydown', onActivity);
  document.removeEventListener('visibilitychange', onVisibility);
  document.documentElement.classList.remove('veiled');
  syncView.value = { status: 'idle', error: null, dirty: false, lastSyncAt: null };
}
