// Service worker registration and the "update ready" flow.
import { signal } from '@preact/signals';

/** True when a new version is downloaded and waiting. The interface shows "Update ready" with a Reload button. */
export const updateReady = signal(false);

let registration: ServiceWorkerRegistration | undefined;
let reloadOnTakeover = false;
let lastCheck = 0;

export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  try {
    const reg = await navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
    registration = reg;
    const watch = (w: ServiceWorker | null) => {
      w?.addEventListener('statechange', () => {
        // "installed" while another worker controls the page = an update, not the first install
        if (w.state === 'installed' && navigator.serviceWorker.controller) updateReady.value = true;
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) updateReady.value = true;
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadOnTakeover) location.reload();
    });
  } catch {
    // Registration can fail in private browsing. The app still works online.
  }
}

/** Ask the browser to look for a new version. Call when the app becomes visible; runs at most once an hour. */
export function checkForUpdate(): void {
  if (Date.now() - lastCheck < 3_600_000) return;
  lastCheck = Date.now();
  void registration?.update().catch(() => undefined);
}

/** Activate the waiting version and reload. Call store.lock() first so nothing is lost. */
export function applyUpdate(): void {
  reloadOnTakeover = true;
  const waiting = registration?.waiting;
  if (waiting) waiting.postMessage('skip-waiting');
  else location.reload();
}
