// Browser and device helpers used by the interface.
import type { ContactMethod } from '../lib/model';

export const isStandalone = (): boolean =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export const isIOS = (): boolean =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Null when the browser can run Connect, otherwise the name of the first missing feature. */
export function missingFeature(): string | null {
  if (!globalThis.isSecureContext) return 'a secure (https) page';
  if (!globalThis.crypto?.subtle) return 'Web Crypto';
  if (!globalThis.indexedDB) return 'IndexedDB';
  if (typeof CompressionStream === 'undefined') return 'compression streams';
  if (typeof WebAssembly === 'undefined') return 'WebAssembly';
  if (!navigator.locks) return 'Web Locks';
  if (typeof crypto.randomUUID !== 'function') return 'crypto.randomUUID';
  return null;
}

/** Resolves after the browser has painted, so a spinner is visible before heavy work (Argon2) starts. */
export const nextPaint = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

export function haptic(): void {
  try {
    navigator.vibrate?.(8);
  } catch { /* not supported */ }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Hands a generated file to the owner: the share sheet where it accepts files (iOS, Android), else a download. */
export async function saveFile(name: string, mime: string, text: string): Promise<void> {
  const file = new File([text], name, { type: mime });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if ((e as { name?: string }).name === 'AbortError') return; // the owner closed the share sheet
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Reads a file the owner picked. Rejects files over 20 MB. */
export async function readPickedFile(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error('too-large');
  return file.text();
}

const digits = (s: string) => s.replace(/[^\d+]/g, '');
const asUrl = (v: string, base: string) => (/^https?:\/\//i.test(v) ? v : base + v.replace(/^@/, ''));

/** The link a contact row opens, or null when it can only be copied. */
export function contactHref(c: ContactMethod): string | null {
  const v = c.value.trim();
  switch (c.kind) {
    case 'phone': return 'tel:' + digits(v);
    case 'email': return 'mailto:' + v;
    case 'whatsapp': return /^https?:/i.test(v) ? v : 'https://wa.me/' + digits(v).replace(/^\+/, '');
    case 'telegram': return asUrl(v, 'https://t.me/');
    case 'signal': return /^https?:/i.test(v) ? v : null;
    case 'linkedin': return asUrl(v, 'https://www.linkedin.com/in/');
    case 'instagram': return asUrl(v, 'https://www.instagram.com/');
    case 'x': return asUrl(v, 'https://x.com/');
    case 'website': return /^https?:\/\//i.test(v) ? v : 'https://' + v;
    case 'address': return 'https://maps.apple.com/?q=' + encodeURIComponent(v); // opens Apple Maps on iOS, a web map elsewhere
    default: return /^https?:\/\//i.test(v) ? v : null;
  }
}
