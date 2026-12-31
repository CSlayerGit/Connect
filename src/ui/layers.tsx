// Things that float or slide: sheets, dialogs, toasts, and the stack of screens above the tabs,
// with their gestures (drag a sheet down, swipe a screen back) and their exits.
import type { ComponentChildren, VNode } from 'preact';
import { createContext } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { type LucideIcon, Check } from 'lucide-preact';
import * as store from '../app/store';
import { S } from './strings';
import { Button, Icon, cx } from './components';
import { holdBack, onEscape } from './ui-state';

type Hold = ReturnType<typeof holdBack>;
let scrims = 0;

/** True inside a screen that is sliding away. Screens use it to keep showing what they showed. */
const LeavingContext = createContext(false);
export const useLeaving = (): boolean => useContext(LeavingContext);

/** Escape runs `handler` while this component is mounted and is the top-most thing that registered. */
export function useEscape(handler: () => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => onEscape(() => ref.current()), []);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/** Moves focus into `ref` on mount (first [data-autofocus], else the heading), and back to the opener on unmount. */
function useFocusScope(ref: { current: HTMLElement | null }, trap: boolean): void {
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const target = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('[data-heading]') ?? el;
    target?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!trap || e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !el.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
}

/** Moves focus to the first [data-autofocus] (else the heading) inside `ref` whenever `dep` changes. */
export function useStepFocus(ref: { current: HTMLElement | null }, dep: unknown, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    (el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('[data-heading]'))?.focus({ preventScroll: true });
  }, [dep]);
}

/** Back, Escape and the scrim all close; `close()` resolves once history has settled so the caller may navigate. */
function useDismiss(onDismiss: () => void): () => Promise<void> {
  const cb = useRef(onDismiss);
  cb.current = onDismiss;
  const hold = useRef<Hold | null>(null);
  const done = useRef<Promise<void> | null>(null);
  const close = (): Promise<void> => {
    if (!done.current) done.current = hold.current ? hold.current.release() : Promise.resolve();
    return done.current;
  };
  useEffect(() => {
    hold.current = holdBack(() => {
      done.current = Promise.resolve();
      cb.current();
    });
    const off = onEscape(() => void close().then(() => cb.current()));
    // While something floats over the bottom of the screen, toasts move to the top so they never cover its buttons.
    document.documentElement.classList.toggle('scrim-open', ++scrims > 0);
    return () => {
      off();
      hold.current?.drop();
      document.documentElement.classList.toggle('scrim-open', --scrims > 0);
    };
  }, []);
  return close;
}

// ---------------------------------------------------------------- leaving

const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

const EXIT_FLOAT_MS = 260; // sheets, dialogs, toasts: a little longer than their CSS exits

/**
 * Plays an exit. Preact removes an element the moment its owner stops rendering it, so on unmount this leaves a
 * lifeless copy behind with the class `leaving`, and removes the copy after `ms`. Nothing waits for the copy:
 * closing, Back and focus behave exactly as they would without the animation.
 * `pin` fixes the copy where the original was drawn, for things that sit in a row with their replacement (toasts).
 * An original marked `data-gone` has already been animated away by hand (a sheet dragged down) and leaves no copy.
 * No copy is left when the app locks or is veiled, so nothing personal outlives either.
 */
function useExit(ref: { current: HTMLElement | null }, ms = EXIT_FLOAT_MS, pin = false): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const phase = store.phase.peek();
    return () => {
      if (!el?.isConnected || 'gone' in el.dataset || reducedMotion()) return;
      // Locking, or the veil over the app switcher, must clear the screen at once: no copy may linger.
      if (store.phase.peek() !== phase || document.documentElement.classList.contains('veiled')) return;
      const ghost = el.cloneNode(true) as HTMLElement;
      // A copy does not carry what was typed. Show the same text, or as many dots for a secret.
      const from = el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select');
      ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select').forEach((field, i) => {
        const src = from[i];
        if (!src) return;
        field.value = src instanceof HTMLInputElement && src.type === 'password' ? '\u2022'.repeat(src.value.length) : src.value;
      });
      ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
      for (const name of ['role', 'aria-live', 'aria-modal', 'aria-label']) ghost.removeAttribute(name);
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.classList.add('leaving');
      if (pin) {
        const box = el.getBoundingClientRect();
        ghost.classList.add('pinned');
        ghost.style.left = `${box.left}px`;
        ghost.style.top = `${box.top}px`;
        ghost.style.width = `${box.width}px`;
        document.body.append(ghost);
      } else {
        (el.closest('.layer, .tabs') ?? document.body).append(ghost);
      }
      window.setTimeout(() => ghost.remove(), ms);
    };
  }, []);
}

/** Finds the touch a gesture started with among those of a later event. */
const touchOf = (e: TouchEvent, id: number): Touch | undefined => {
  for (const t of [...e.touches, ...e.changedTouches]) if (t.identifier === id) return t;
  return undefined;
};

/** Runs `then` once `el` has finished a transition of `prop`, or after `ms` if the browser never says so. */
function afterTransition(el: HTMLElement, prop: string, ms: number, then: () => void): void {
  let over = false;
  const done = (e?: TransitionEvent) => {
    if (over || (e && (e.target !== el || e.propertyName !== prop))) return;
    over = true;
    el.removeEventListener('transitionend', done);
    clearTimeout(timer);
    then();
  };
  const timer = window.setTimeout(() => done(), ms + 80);
  el.addEventListener('transitionend', done);
}

/**
 * Lets a sheet be dragged down and flicked away. A drag that starts on the grabber or title always moves the sheet;
 * one that starts on the rows moves it only when they are scrolled to the top, so a long list still scrolls.
 */
function useSheetDrag(sheetRef: { current: HTMLElement | null }, scrimRef: { current: HTMLElement | null }, dismiss: () => void): void {
  const cb = useRef(dismiss);
  cb.current = dismiss;
  useEffect(() => {
    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (!sheet || !scrim) return;
    let drag: { id: number; y0: number; y: number; at: number; v: number; active: boolean; body: Element | null; h: number } | null = null;
    let leaving = false;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (drag || leaving || e.touches.length !== 1 || !t) return;
      drag = { id: t.identifier, y0: t.clientY, y: 0, at: e.timeStamp, v: 0, active: false, body: (e.target as Element).closest('.sheet-body'), h: sheet.offsetHeight };
    };
    const move = (e: TouchEvent) => {
      const d = drag;
      const t = d && touchOf(e, d.id);
      if (!d || !t) return;
      if (!d.active) {
        const dy = t.clientY - d.y0;
        if (Math.abs(dy) < 6) return;
        if (dy < 0 || (d.body && d.body.scrollTop > 0)) {
          drag = null; // the rows want this one
          return;
        }
        d.active = true;
        d.y0 = t.clientY;
        d.at = e.timeStamp;
        sheet.style.animation = 'none';
        sheet.dataset.drag = '';
        scrim.dataset.drag = '';
      }
      if (e.cancelable) e.preventDefault(); // keep the rows from scrolling or bouncing under the finger
      const y = Math.max(0, t.clientY - d.y0);
      const dt = e.timeStamp - d.at;
      if (dt > 0) d.v = 0.6 * ((y - d.y) / dt) + 0.4 * d.v;
      d.y = y;
      d.at = e.timeStamp;
      sheet.style.transform = `translate3d(0,${y}px,0)`;
      scrim.style.setProperty('--scrim-p', String(Math.max(0, 1 - y / d.h)));
    };
    const end = (e: TouchEvent) => {
      const d = drag;
      if (!d || (e.type !== 'touchcancel' && !touchOf(e, d.id))) return;
      drag = null;
      if (!d.active) return;
      const away = e.type !== 'touchcancel' && (d.v > 0.5 || (d.y > d.h * 0.35 && d.v > -0.2));
      delete sheet.dataset.drag;
      delete scrim.dataset.drag;
      sheet.style.transition = 'transform 260ms var(--ease)';
      sheet.style.transform = away ? 'translate3d(0,105%,0)' : 'translate3d(0,0,0)';
      scrim.style.setProperty('--scrim-p', away ? '0' : '1');
      if (away) {
        leaving = true;
        scrim.inert = true;
      }
      afterTransition(sheet, 'transform', 260, () => {
        if (away) {
          scrim.dataset.gone = ''; // already off the screen: no exit copy
          cb.current();
        } else {
          sheet.style.transition = '';
          sheet.style.transform = '';
          scrim.style.removeProperty('--scrim-p');
        }
      });
    };
    sheet.addEventListener('touchstart', start, { passive: true });
    sheet.addEventListener('touchmove', move, { passive: false });
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', end);
    return () => {
      sheet.removeEventListener('touchstart', start);
      sheet.removeEventListener('touchmove', move);
      sheet.removeEventListener('touchend', end);
      sheet.removeEventListener('touchcancel', end);
    };
  }, []);
}

// ---------------------------------------------------------------- Sheet

export type Pick = (then?: () => void) => void;

export function Sheet({ title, onClose, children, tall, closeLabel = S.generic.cancel, top }: {
  title?: string;
  closeLabel?: string;
  /** Fixed content above the scrolling rows (a search field). */
  top?: ComponentChildren;
  onClose: () => void;
  /** Rows. Call `pick(fn)` from a row to close the sheet and then run `fn`. */
  children: (pick: Pick) => ComponentChildren;
  tall?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const close = useDismiss(onClose);
  useFocusScope(ref, true);
  useExit(scrim);
  const pick: Pick = (then) => void close().then(() => {
    onClose();
    then?.();
  });
  useSheetDrag(ref, scrim, () => pick());
  return (
    <div class="scrim scrim-sheet" ref={scrim} onClick={(e) => { if (e.target === e.currentTarget) pick(); }}>
      <div class={cx('sheet', tall && 'sheet-tall')} role="dialog" aria-modal="true" aria-label={title ?? S.generic.more} ref={ref} tabIndex={-1}>
        <span class="sheet-grabber" aria-hidden="true" />
        {title && <h2 class="sheet-title" data-heading tabIndex={-1}>{title}</h2>}
        {top && <div class="sheet-top">{top}</div>}
        <div class="sheet-body">{children(pick)}</div>
        <button type="button" class="sheet-row sheet-cancel" onClick={() => pick()}>{closeLabel}</button>
      </div>
    </div>
  );
}

export function SheetRow({ icon, label, onClick, danger, checked, detail }: {
  icon?: LucideIcon;
  label: string;
  onClick: () => void;
  danger?: boolean;
  checked?: boolean;
  detail?: string | number;
}) {
  return (
    <button type="button" class={cx('sheet-row', danger && 'sheet-row-danger')} onClick={onClick} aria-pressed={checked}>
      {icon && <Icon icon={icon} size={22} />}
      <span class="sheet-row-label">{label}</span>
      {detail !== undefined && <span class="sheet-row-detail">{detail}</span>}
      {checked && <Icon icon={Check} size={20} class="sheet-row-check" />}
    </button>
  );
}

// ---------------------------------------------------------------- Dialog

export function Dialog({ title, body, warn, children, cancelLabel = S.generic.cancel, confirmLabel, danger, busy, confirmDisabled, onCancel, onConfirm }: {
  title: string;
  body?: string;
  /** A second paragraph in the danger colour. */
  warn?: string | null;
  children?: ComponentChildren;
  cancelLabel?: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  onCancel: () => void;
  /** `close()` removes the dialog's Back entry; await it before navigating. The parent then unmounts the dialog. */
  onConfirm: (close: () => Promise<void>) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const close = useDismiss(onCancel);
  useFocusScope(ref, true);
  useExit(scrim);
  const cancel = () => void close().then(onCancel);
  return (
    <div class="scrim scrim-dialog" ref={scrim} onClick={(e) => { if (e.target === e.currentTarget && !busy) cancel(); }}>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <form
          class="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && !confirmDisabled) onConfirm(close);
          }}
        >
          <h2 class="dialog-title" data-heading tabIndex={-1}>{title}</h2>
          {body && <p class="dialog-body">{body}</p>}
          {warn && <p class="dialog-body dialog-warn">{warn}</p>}
          {children}
          <div class="dialog-buttons">
            <Button variant="secondary" onClick={cancel} disabled={busy}>{cancelLabel}</Button>
            <Button variant={danger ? 'danger' : 'primary'} class={danger ? 'btn-danger-solid' : undefined} type="submit" busy={busy} disabled={confirmDisabled}>
              {confirmLabel}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Toast

function ToastItem({ t }: { t: NonNullable<typeof store.toast.value> }) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref, EXIT_FLOAT_MS, true);
  return (
    <div class={cx('toast', t.tone === 'error' && 'toast-error')} ref={ref}>
      <span class="toast-text">{t.text}</span>
      {t.action && (
        <button
          type="button"
          class="toast-action"
          onClick={() => {
            const run = t.action!.run;
            store.toast.value = null;
            run();
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}

export function ToastHost() {
  const t = store.toast.value;
  return (
    <div class="toast-host" role="status" aria-live="polite">
      {t && <ToastItem key={t.id} t={t} />}
    </div>
  );
}

// ---------------------------------------------------------------- screen stack

export interface LayerSpec {
  key: string;
  kind: 'push' | 'modal';
  node: VNode;
  /** Closes the screen. A pushed screen that has one can be swiped away from the left edge. */
  onBack?: () => void;
}

const EXIT_MS = 420; // a little longer than --t-screen
const EDGE_PX = 24; // how far from the left edge a back swipe may start
/** Screens that were swiped off by hand. They are already out of sight, so they skip the slide-out. */
const swiped = new Set<string>();

/**
 * Back swipe: a finger that starts at the left edge drags the screen with it, while the screen beneath slides back
 * into place. Let go past halfway, or with a flick, and the screen closes; otherwise it settles back.
 * `settle` is called when a drag starts, so the screen stops counting as "entering".
 */
function useSwipeBack(ref: { current: HTMLElement | null }, spec: LayerSpec, enabled: boolean, settle: () => void): void {
  const live = useRef({ spec, settle });
  live.current = { spec, settle };
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let drag: { id: number; x0: number; y0: number; x: number; at: number; v: number; active: boolean; w: number; under: HTMLElement | null } | null = null;
    let busy = false;
    let under: HTMLElement | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (drag || busy || e.touches.length !== 1 || !t) return;
      const edge = EDGE_PX + (parseFloat(getComputedStyle(el).getPropertyValue('--safe-left')) || 0);
      if (t.clientX > edge || document.documentElement.classList.contains('scrim-open')) return;
      // Taking the touch keeps iOS from starting its own back swipe, which would close the screen and then play
      // the slide-out a second time. It also swallows the tap, so `end` makes the click itself.
      if (e.cancelable) e.preventDefault();
      under = el.previousElementSibling as HTMLElement | null;
      drag = { id: t.identifier, x0: t.clientX, y0: t.clientY, x: 0, at: e.timeStamp, v: 0, active: false, w: el.offsetWidth, under };
    };
    const move = (e: TouchEvent) => {
      const d = drag;
      const t = d && touchOf(e, d.id);
      if (!d || !t) return;
      if (!d.active) {
        if (Math.abs(t.clientX - d.x0) < 8 && Math.abs(t.clientY - d.y0) < 8) return;
        d.active = true;
        live.current.settle();
        el.style.animation = 'none';
        el.dataset.drag = '';
        if (d.under) d.under.dataset.drag = '';
      }
      const x = Math.max(0, t.clientX - d.x0);
      const dt = e.timeStamp - d.at;
      if (dt > 0) d.v = 0.6 * ((x - d.x) / dt) + 0.4 * d.v;
      d.x = x;
      d.at = e.timeStamp;
      el.style.transform = `translate3d(${x}px,0,0)`;
      d.under?.style.setProperty('--under-p', String(Math.max(0, 1 - x / d.w)));
    };
    const end = (e: TouchEvent) => {
      const d = drag;
      if (!d || (e.type !== 'touchcancel' && !touchOf(e, d.id))) return;
      drag = null;
      if (!d.active) {
        if (e.type === 'touchcancel') return;
        const hit = document.elementFromPoint(d.x0, d.y0)?.closest<HTMLElement>('button, a, input, select, textarea, label');
        if (hit && el.contains(hit)) {
          if (hit.matches('input, select, textarea')) hit.focus();
          hit.click();
        }
        return;
      }
      const away = e.type !== 'touchcancel' && (d.v > 0.4 || (d.x > d.w * 0.5 && d.v > -0.2));
      const ms = away ? Math.max(160, Math.min(320, ((d.w - d.x) / Math.max(d.v, 0.9)) * 1.4)) : 280;
      busy = true;
      delete el.dataset.drag;
      if (d.under) {
        delete d.under.dataset.drag;
        d.under.style.setProperty('--under-t', `${ms}ms`);
        d.under.style.setProperty('--under-p', away ? '0' : '1');
      }
      el.style.transition = `transform ${ms}ms var(--ease)`;
      el.style.transform = away ? 'translate3d(100%,0,0)' : 'translate3d(0,0,0)';
      afterTransition(el, 'transform', ms, () => {
        busy = false;
        d.under?.style.removeProperty('--under-t');
        if (away) {
          const { spec: now } = live.current;
          swiped.add(now.key);
          el.inert = true;
          now.onBack?.(); // the screen stays parked off the right edge until the route has moved on
        } else {
          el.style.transition = '';
          el.style.transform = '';
          el.style.animation = '';
          d.under?.style.removeProperty('--under-p');
        }
      });
    };
    el.addEventListener('touchstart', start, { passive: false });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      // Runs in the same commit that takes `data-under` off the screen beneath, so nothing jumps.
      under?.style.removeProperty('--under-p');
      if (under) delete under.dataset.drag;
    };
  }, [enabled]);
}

function Layer({ spec, leaving, covered, under }: { spec: LayerSpec; leaving: boolean; covered: boolean; under?: LayerSpec['kind'] }) {
  const ref = useRef<HTMLDivElement>(null);
  // "Entering" lasts for the slide-in only. Once it is over the element carries no animation, so a drag can move it.
  const [entered, setEntered] = useState(false);
  useFocusScope(ref, false);
  useSwipeBack(ref, spec, spec.kind === 'push' && !!spec.onBack && !leaving && !covered, () => setEntered(true));
  return (
    <div
      class={cx('layer', `layer-${spec.kind}`, leaving ? 'layer-leaving' : !entered && 'layer-enter')}
      data-under={leaving ? undefined : under}
      ref={ref}
      tabIndex={-1}
      inert={leaving || covered}
      onAnimationEnd={(e) => { if (e.target === e.currentTarget) setEntered(true); }}
    >
      <LeavingContext.Provider value={leaving}>{spec.node}</LeavingContext.Provider>
    </div>
  );
}

/** Renders the open screens, and keeps a closed one mounted for the length of its slide-out. */
export function LayerStack({ layers }: { layers: LayerSpec[] }) {
  const prev = useRef<LayerSpec[]>([]);
  const [gone, setGone] = useState<LayerSpec[]>([]);
  const keys = new Set(layers.map((l) => l.key));
  const removed = prev.current.filter((l) => !keys.has(l.key) && !swiped.has(l.key));
  const leaving = [...gone.filter((g) => !removed.some((r) => r.key === g.key)), ...removed].filter((l) => !keys.has(l.key));
  useLayoutEffect(() => {
    for (const l of prev.current) if (!keys.has(l.key)) swiped.delete(l.key);
    prev.current = layers;
    if (removed.length === 0) return;
    setGone((g) => [...g.filter((x) => !removed.some((r) => r.key === x.key)), ...removed]);
    window.setTimeout(() => setGone((g) => g.filter((x) => !removed.includes(x))), EXIT_MS);
  });
  return (
    <>
      {layers.map((l, i) => <Layer key={l.key} spec={l} leaving={false} covered={i < layers.length - 1} under={layers[i + 1]?.kind} />)}
      {leaving.map((l) => <Layer key={l.key} spec={l} leaving covered={false} />)}
    </>
  );
}

// ---------------------------------------------------------------- unsaved-changes guard for forms

/**
 * Asks before a dirty form is left by Cancel, Escape or the browser's Back.
 * `leave` closes the form (router.back). Returns what the form needs to render the dialog and to exit after saving.
 */
export function useLeaveGuard(dirty: boolean, leave: () => void) {
  const [asking, setAsking] = useState(false);
  const hold = useRef<Hold | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    if (!dirty || hold.current || asking) return;
    hold.current = holdBack(() => {
      hold.current = null;
      if (dirtyRef.current) setAsking(true);
      else leaveRef.current();
    });
  }, [dirty, asking]);
  useEffect(() => () => hold.current?.drop(), []);
  const release = async () => {
    const h = hold.current;
    hold.current = null;
    if (h) await h.release();
  };
  const request = () => {
    if (dirtyRef.current) setAsking(true);
    else void release().then(() => leaveRef.current());
  };
  useEscape(request);
  /** After Save or Discard: let go of Back, then run `then` (usually router.back). */
  const exit = async (then: () => void) => {
    await release();
    then();
  };
  return {
    asking,
    /** Cancel was tapped. */
    request,
    keep: () => setAsking(false),
    exit,
    discard: () => exit(() => leaveRef.current()),
  };
}

export function DiscardDialog({ title, guard }: { title: string; guard: ReturnType<typeof useLeaveGuard> }) {
  if (!guard.asking) return null;
  return (
    <Dialog
      title={title}
      cancelLabel={S.generic.keepEditing}
      confirmLabel={S.generic.discard}
      danger
      onCancel={guard.keep}
      onConfirm={(close) => void close().then(guard.discard)}
    />
  );
}
