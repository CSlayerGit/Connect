// The one place the interface reads state from and sends actions to.
import { signal, computed } from '@preact/signals';
import { type VaultData, emptyData } from '../lib/model';
import { type Unlocked, loadDevice, release } from '../lib/service';
import { livePeople, tagCounts, lastContactMap, dueList, upcomingBirthdays, undoChange } from '../lib/people';
import { buildIndex } from '../lib/search';
import { today } from '../lib/dates';
import { biometricsAvailable } from '../lib/webauthn';
import { missingFeature } from './platform';
import { resetRoute } from './router';
import * as scheduler from './scheduler';

export type Phase =
  | 'boot' // deciding what to show
  | 'unsupported' // browser lacks a required feature (see `unsupported`)
  | 'other-tab' // Connect is open in another tab or window
  | 'setup' // nothing on this device yet
  | 'locked'
  | 'unlocked';

export const phase = signal<Phase>('boot');
export const unsupported = signal<string | null>(null);
/** Biometric unlock is switched on for this device. */
export const biometricsOn = signal(false);
/** This browser could do biometric unlock (decides whether to offer it). */
export const biometricsPossible = signal(false);
export const tokenExpiresOn = signal<string | null>(null);

/** The decrypted data. Empty whenever the app is not unlocked. */
export const data = signal<VaultData>(emptyData());
export const todayStr = signal(today());

export const people = computed(() => livePeople(data.value));
export const searchIndex = computed(() => buildIndex(people.value));
export const tags = computed(() => tagCounts(data.value));
export const lastContact = computed(() => lastContactMap(data.value, todayStr.value));
export const due = computed(() => dueList(data.value, todayStr.value));
export const birthdays = computed(() => upcomingBirthdays(data.value, todayStr.value));

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  tone?: 'plain' | 'error';
}
export const toast = signal<Toast | null>(null);
let toastSeq = 0;
let toastTimer: number | undefined;

export function showToast(t: Omit<Toast, 'id'>, ms = t.action ? 6000 : 3000): void {
  clearTimeout(toastTimer);
  const id = ++toastSeq;
  toast.value = { ...t, id };
  toastTimer = window.setTimeout(() => { if (toast.value?.id === id) toast.value = null; }, ms);
}

let current: Unlocked | null = null;

/** The unlocked vault, for screens that call lib/service functions (change passphrase, export, ...). */
export function vault(): Unlocked {
  if (!current) throw new Error('locked');
  return current;
}

async function refreshDeviceFlags(): Promise<void> {
  const d = await loadDevice();
  biometricsOn.value = !!d?.prf;
  tokenExpiresOn.value = d?.tokenExpiresOn ?? null;
}
/** Call after enabling or disabling biometrics or updating the token. */
export const deviceChanged = refreshDeviceFlags;

/** Hold the single-tab lock for the life of this tab. Resolves false when another tab already has it. */
function holdTabLock(steal: boolean): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request('connect-tab', steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        return new Promise<void>(() => undefined); // never settles: held until this tab closes or the lock is stolen
      })
      .catch(() => {
        // Another tab took over ("Use Connect here").
        void lock().then(() => { phase.value = 'other-tab'; });
      });
  });
}

/** First call at startup. */
export async function boot(): Promise<void> {
  const missing = missingFeature();
  if (missing) {
    unsupported.value = missing;
    phase.value = 'unsupported';
    return;
  }
  if (!(await holdTabLock(false))) {
    phase.value = 'other-tab';
    return;
  }
  await afterTabLock();
}

/** "Use Connect here" on the other-tab screen. */
export async function takeOver(): Promise<void> {
  await holdTabLock(true);
  await afterTabLock();
}

async function afterTabLock(): Promise<void> {
  biometricsPossible.value = await biometricsAvailable();
  const device = await loadDevice();
  await refreshDeviceFlags();
  phase.value = device ? 'locked' : 'setup';
}

/** Call with the result of createVault / joinVault / unlock / unlockWithBiometrics. */
export function enter(u: Unlocked): void {
  current = u;
  u.session.onChange = () => { data.value = u.session.data; };
  data.value = u.session.data;
  todayStr.value = today();
  void refreshDeviceFlags();
  phase.value = 'unlocked';
  scheduler.start(u, () => void lock());
}

/** Forget the key and the decrypted data. Safe to call at any time. */
export async function lock(): Promise<void> {
  const u = current;
  if (!u) return;
  current = null;
  scheduler.stop();
  u.session.onChange = null;
  clearTimeout(toastTimer);
  toast.value = null;
  data.value = emptyData();
  resetRoute();
  phase.value = 'locked';
  // Final save, then one last push in the background so a lost phone does not take unsynced edits with it.
  // The engine keeps the key only until this settles; the next unlock waits for it (lib/service release()).
  const flushed = u.engine.flush();
  release(u, flushed.then(() => (u.engine.dirty && navigator.onLine ? u.engine.sync() : undefined)));
  await flushed.catch(() => undefined);
}

/** After wipeDevice(): back to first-run setup. */
export function forgetDevice(): void {
  current = null;
  scheduler.stop();
  data.value = emptyData();
  biometricsOn.value = false;
  resetRoute();
  phase.value = 'setup';
}

/**
 * Every data change goes through here.
 *   act((d, ts) => deletePerson(d, id, ts), 'Deleted Ada Lovelace');
 * Pass `undoText` to show a toast with Undo. Throws ValidationError from lib/people unchanged.
 */
export function act(change: (d: VaultData, ts: number) => VaultData, undoText?: string): void {
  const u = vault();
  const before = u.session.data;
  const after = change(before, u.session.now());
  if (after === before) return;
  u.session.apply(after);
  void u.engine.flush();
  scheduler.edited();
  if (undoText) {
    showToast({
      text: undoText,
      action: { label: 'Undo', run: () => act((d, ts) => undoChange(d, before, after, ts)) },
    });
  }
}

/** Key-slot changes (passphrase, recovery key) and imports change the session directly; call this afterwards. */
export function changedOutsideAct(): void {
  const u = vault();
  data.value = u.session.data;
  void u.engine.flush();
  scheduler.edited();
}

// Keep "today" current: on return to the app and shortly after midnight.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') todayStr.value = today();
});
window.setInterval(() => { todayStr.value = today(); }, 60_000);
