// Things that float or slide: sheets, dialogs, toasts, and the stack of screens above the tabs.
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
  const close = useDismiss(onClose);
  useFocusScope(ref, true);
  const pick: Pick = (then) => void close().then(() => {
    onClose();
    then?.();
  });
  return (
    <div class="scrim scrim-sheet" onClick={(e) => { if (e.target === e.currentTarget) pick(); }}>
      <div class={cx('sheet', tall && 'sheet-tall')} role="dialog" aria-modal="true" aria-label={title ?? S.generic.more} ref={ref} tabIndex={-1}>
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
  const close = useDismiss(onCancel);
  useFocusScope(ref, true);
  const cancel = () => void close().then(onCancel);
  return (
    <div class="scrim scrim-dialog" onClick={(e) => { if (e.target === e.currentTarget && !busy) cancel(); }}>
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

export function ToastHost() {
  const t = store.toast.value;
  return (
    <div class="toast-host" role="status" aria-live="polite">
      {t && (
        <div class={cx('toast', t.tone === 'error' && 'toast-error')} key={t.id}>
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
      )}
    </div>
  );
}

// ---------------------------------------------------------------- screen stack

export interface LayerSpec {
  key: string;
  kind: 'push' | 'modal';
  node: VNode;
}

const EXIT_MS = 260;

function Layer({ spec, leaving, covered }: { spec: LayerSpec; leaving: boolean; covered: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, false);
  return (
    <div class={cx('layer', `layer-${spec.kind}`, leaving && 'layer-leaving')} ref={ref} tabIndex={-1} inert={leaving || covered}>
      <LeavingContext.Provider value={leaving}>{spec.node}</LeavingContext.Provider>
    </div>
  );
}

/** Renders the open screens, and keeps a closed one mounted for the length of its slide-out. */
export function LayerStack({ layers }: { layers: LayerSpec[] }) {
  const prev = useRef<LayerSpec[]>([]);
  const [gone, setGone] = useState<LayerSpec[]>([]);
  const keys = new Set(layers.map((l) => l.key));
  const removed = prev.current.filter((l) => !keys.has(l.key));
  const leaving = [...gone.filter((g) => !removed.some((r) => r.key === g.key)), ...removed].filter((l) => !keys.has(l.key));
  useLayoutEffect(() => {
    prev.current = layers;
    if (removed.length === 0) return;
    setGone((g) => [...g.filter((x) => !removed.some((r) => r.key === x.key)), ...removed]);
    window.setTimeout(() => setGone((g) => g.filter((x) => !removed.includes(x))), EXIT_MS);
  });
  return (
    <>
      {layers.map((l, i) => <Layer key={l.key} spec={l} leaving={false} covered={i < layers.length - 1} />)}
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
