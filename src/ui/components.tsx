// Shared components (build spec, section 11.5). Styles live in styles/components.css.
import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { Component } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  type LucideIcon, Check, ChevronLeft, CloudAlert, CloudCheck, CloudOff, Eye, EyeOff, Plus, RefreshCw, Search, Settings, Star,
  Sun, Users, X,
} from 'lucide-preact';
import type { Person } from '../lib/model';
import { initials, tintIndex, fold } from '../lib/search';
import { normalizeTag } from '../lib/people';
import * as store from '../app/store';
import { syncView } from '../app/scheduler';
import { go } from '../app/router';
import { S } from './strings';
import { type Parts, composeDate, splitDate } from './format';
import { currentTab } from './ui-state';

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** A lucide icon at the spec's stroke width, hidden from screen readers. */
export function Icon({ icon: I, size = 22, class: cls }: { icon: LucideIcon; size?: number; class?: string }) {
  return <I size={size} strokeWidth={1.75} class={cls} aria-hidden="true" focusable="false" />;
}

export function Spinner({ class: cls }: { class?: string }) {
  return <span class={cx('spinner', cls)} aria-hidden="true" />;
}

/** The app mark: two linked rings on bottle green. Inline SVG, so it needs no image request. */
export function AppMark({ size = 64 }: { size?: number }) {
  return (
    <svg class="app-mark" width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" focusable="false">
      <rect width="512" height="512" rx="112" class="app-mark-bg" />
      <circle cx="200" cy="256" r="92" fill="none" class="app-mark-a" stroke-width="36" />
      <circle cx="312" cy="256" r="92" fill="none" class="app-mark-b" stroke-width="36" />
    </svg>
  );
}

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'icon'> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  busy?: boolean;
  block?: boolean;
  small?: boolean;
  icon?: LucideIcon;
  class?: string;
};

export function Button({ variant = 'primary', busy, block, small, icon, class: cls, children, disabled, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      class={cx('btn', `btn-${variant}`, block && 'btn-block', small && 'btn-small', cls)}
      disabled={disabled || busy}
      aria-busy={busy ? 'true' : undefined}
      {...rest}
    >
      {busy ? <Spinner /> : (
        <>
          {icon && <Icon icon={icon} size={20} />}
          <span>{children}</span>
        </>
      )}
    </button>
  );
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class' | 'icon' | 'label'> & {
  icon: LucideIcon;
  label: string;
  size?: number;
  class?: string;
};

export function IconButton({ icon, label, size = 22, class: cls, type, ...rest }: IconButtonProps) {
  return (
    <button type={type ?? 'button'} class={cx('icon-btn', cls)} aria-label={label} title={label} {...rest}>
      <Icon icon={icon} size={size} />
    </button>
  );
}

// ---------------------------------------------------------------- people

export function Monogram({ person, large }: { person: Pick<Person, 'id' | 'name'>; large?: boolean }) {
  return (
    <span class={cx('monogram', large && 'monogram-lg', `tint-${tintIndex(person.id)}`, 'name')} aria-hidden="true">
      {initials(person.name)}
    </span>
  );
}

interface PersonRowProps {
  person: Person;
  line?: string | null;
  /** Brass text before the secondary line ("Due today"). */
  alert?: string | null;
  onOpen: (id: string) => void;
  trailing?: ComponentChildren;
}

/** One ruled row. Re-renders only when its own props change, so typing in search stays fast with 2,000 people. */
export class PersonRow extends Component<PersonRowProps> {
  shouldComponentUpdate(next: PersonRowProps): boolean {
    const p = this.props;
    return next.person !== p.person || next.line !== p.line || next.alert !== p.alert || next.trailing !== p.trailing || next.onOpen !== p.onOpen;
  }

  render({ person, line, alert, onOpen, trailing }: PersonRowProps) {
    return (
      <li class="person-row">
        <button type="button" class="person-row-main" onClick={() => onOpen(person.id)}>
          <Monogram person={person} />
          <span class="person-row-text">
            <span class="person-row-name name">{person.name}</span>
            {(line || alert) && (
              <span class="person-row-line">
                {alert && <span class="brass">{alert}</span>}
                {alert && line ? ' ' : ''}
                {line}
              </span>
            )}
          </span>
          {person.favorite && (
            <span class="person-row-star">
              <Icon icon={Star} size={18} class="star-on" />
              <span class="visually-hidden">{S.people.favourite}</span>
            </span>
          )}
        </button>
        {trailing}
      </li>
    );
  }
}

// ---------------------------------------------------------------- headers and navigation

/**
 * The bar across the top of a screen. It floats over the scroll area, clear at rest and frosted once content is under it.
 * `collapse`: the screen shows its own large title (LargeTitle, or the person's name); this small centred one
 * fades in when that has scrolled away. Without it the small title is the screen's heading and always shows.
 * `below` is a strip pinned under the bar (the banner). Use together with `useNav()` on the screen element.
 */
export function ScreenHeader({ title, onBack, children, collapse, below }: {
  title?: string;
  onBack?: () => void;
  children?: ComponentChildren;
  collapse?: boolean;
  below?: ComponentChildren;
}) {
  return (
    <header class="screen-header">
      <div class="header-inner">
        <div class="header-side">
          {onBack && <IconButton icon={ChevronLeft} label={S.generic.back} size={26} onClick={onBack} />}
        </div>
        {title && !collapse
          ? <h1 class="nav-title" tabIndex={-1} data-heading>{title}</h1>
          : <div class="nav-title nav-title-late" aria-hidden="true">{title}</div>}
        <div class="header-side header-actions">{children}</div>
      </div>
      {below}
    </header>
  );
}

/** The big title at the top of a tab's scroll area. It scrolls away with the content. */
export function LargeTitle({ children }: { children: ComponentChildren }) {
  return <h1 class="large-title name" tabIndex={-1} data-heading data-large-title>{children}</h1>;
}

/**
 * Ties a screen's header to its scroll area. Put the returned ref on the `.screen.screen-nav` element.
 * It keeps `--head-h` at the header's real height, and sets `data-nav` to "top", "scrolled" (content is under the
 * header) or "collapsed" (the element marked `data-large-title` has gone under it).
 * Both are written straight to the DOM, so scrolling never re-renders the screen.
 */
export function useNav(): { current: HTMLDivElement | null } {
  const ref = useRef<HTMLDivElement>(null);
  const poke = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    const head = el?.querySelector<HTMLElement>(':scope > .screen-header');
    if (!el || !head) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const edge = head.getBoundingClientRect().bottom;
      const big = el.querySelector<HTMLElement>('[data-large-title]');
      const sc = el.querySelector<HTMLElement>('.scroll');
      const state = big && big.getBoundingClientRect().bottom < edge + 6 ? 'collapsed' : sc && sc.scrollTop > 2 ? 'scrolled' : 'top';
      if (el.dataset.nav !== state) el.dataset.nav = state;
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    const size = () => {
      el.style.setProperty('--head-h', `${head.offsetHeight}px`);
      queue();
    };
    const ro = new ResizeObserver(size);
    ro.observe(head);
    size();
    read();
    poke.current = queue;
    // Scroll events do not bubble, but they can be captured on the way down.
    el.addEventListener('scroll', queue, { capture: true, passive: true });
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', queue, { capture: true });
    };
  }, []);
  // The scroll area can be swapped by a render (empty list, then a list): look again after each one.
  useLayoutEffect(() => poke.current?.());
  return ref;
}

export function ModalHeader({ title, onCancel, onSave, canSave, saveLabel = S.generic.save, busy }: {
  title: string;
  onCancel: () => void;
  onSave?: () => void;
  canSave?: boolean;
  saveLabel?: string;
  busy?: boolean;
}) {
  return (
    <header class="screen-header modal-header">
      <div class="header-inner">
        <button type="button" class="text-btn text-btn-quiet" onClick={onCancel}>{S.generic.cancel}</button>
        <h1 class="modal-title" tabIndex={-1} data-heading>{title}</h1>
        {onSave ? (
          <button type="button" class="text-btn text-btn-primary" onClick={onSave} disabled={!canSave || busy} aria-busy={busy ? 'true' : undefined}>
            {saveLabel}
          </button>
        ) : <span class="text-btn-space" />}
      </div>
    </header>
  );
}

function TabBar() {
  const tab = currentTab.value;
  const dueCount = store.due.value.length;
  const badge = dueCount > 0 || store.birthdays.value.some((b) => b.inDays === 0);
  const item = (name: 'people' | 'today' | 'settings', icon: LucideIcon, label: string, hash: string, aria?: string, dot?: boolean) => (
    <a
      class={cx('tab', tab === name && 'tab-active')}
      href={hash}
      aria-current={tab === name ? 'page' : undefined}
      aria-label={aria}
      onClick={(e) => {
        e.preventDefault();
        go(hash, true);
      }}
    >
      <span class="tab-icon">
        <Icon icon={icon} size={24} />
        {dot && <span class="tab-dot" />}
      </span>
      <span class="tab-label">{label}</span>
    </a>
  );
  return (
    <nav class="tabbar" aria-label={S.app} data-tab={tab}>
      <span class="tab-pill" aria-hidden="true" />
      {item('people', Users, S.tabs.people, '#/')}
      {item('today', Sun, S.tabs.today, '#/today', badge && dueCount > 0 ? S.tabs.todayBadge(dueCount) : undefined, badge)}
      {item('settings', Settings, S.tabs.settings, '#/settings')}
    </nav>
  );
}

/** What floats over the bottom of the tabs: the tab bar, and beside it the add button (tucked away on Settings). */
export function Dock() {
  const off = currentTab.value === 'settings';
  return (
    <>
      <div class="dock-fade" aria-hidden="true" />
      <div class="dock">
        <TabBar />
        <button
          type="button"
          class={cx('add-btn', off && 'add-btn-off')}
          aria-label={S.tabs.add}
          title={S.tabs.add}
          inert={off}
          onClick={() => go('#/new')}
        >
          <Icon icon={Plus} size={26} />
        </button>
      </div>
    </>
  );
}

export function SyncIndicator() {
  const v = syncView.value;
  let icon: LucideIcon = CloudCheck;
  let label: string = S.sync.synced;
  let cls = 'sync-ok';
  if (v.status === 'error') {
    icon = CloudAlert;
    label = S.sync.attention;
    cls = 'sync-error';
  } else if (v.status === 'offline') {
    icon = CloudOff;
    label = S.sync.offline;
    cls = 'sync-offline';
  } else if (v.status === 'syncing' || v.dirty) {
    icon = RefreshCw;
    label = S.sync.syncing;
    cls = v.status === 'syncing' ? 'sync-busy spinning' : 'sync-busy';
  }
  return (
    <span role="status">
      <IconButton icon={icon} label={label} class={cls} onClick={() => go('#/settings/sync')} />
    </span>
  );
}

export function Banner({ text, action, onAction, error }: { text: string; action?: string; onAction?: () => void; error?: boolean }) {
  return (
    <div class={cx('banner', error && 'banner-error')} role="status">
      <span class="banner-text">{text}</span>
      {action && <button type="button" class="text-btn text-btn-primary banner-action" onClick={onAction}>{action}</button>}
    </div>
  );
}

export function EmptyState({ icon, title, text, children }: { icon: LucideIcon; title: string; text?: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <Icon icon={icon} size={40} class="empty-icon" />
      <h2 class="empty-title name">{title}</h2>
      {text && <p class="empty-text">{text}</p>}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- form controls

export function FieldFrame({ label, error, helper, id, children, hideLabel }: {
  label: string;
  id: string;
  error?: string | null;
  helper?: ComponentChildren;
  hideLabel?: boolean;
  children: ComponentChildren;
}) {
  return (
    <div class={cx('field', error && 'field-error')} data-field={id}>
      <label class={cx('field-label', hideLabel && 'visually-hidden')} for={id}>{label}</label>
      {children}
      {error && <p class="field-msg field-msg-error" id={`${id}-msg`} role="status">{error}</p>}
      {!error && helper && <p class="field-msg" id={`${id}-msg`}>{helper}</p>}
    </div>
  );
}

/** The plain attributes screens pass through to the input or text area. */
interface ControlAttrs {
  id?: string;
  type?: string;
  placeholder?: string;
  autocomplete?: string;
  autocapitalize?: string;
  autocorrect?: string;
  spellcheck?: boolean;
  inputmode?: string;
  enterkeyhint?: string;
  maxLength?: number;
  rows?: number;
  disabled?: boolean;
}

type TextFieldProps = Omit<ControlAttrs, 'rows'> & {
  label: string;
  value: string;
  onValue: (v: string) => void;
  error?: string | null;
  helper?: ComponentChildren;
  hideLabel?: boolean;
  trailing?: ComponentChildren;
  inputRef?: { current: HTMLInputElement | null };
  shake?: number;
};

export function TextField({ label, value, onValue, error, helper, hideLabel, trailing, inputRef, shake, id: given, ...rest }: TextFieldProps) {
  const auto = useId();
  const id = given ?? auto;
  return (
    <FieldFrame label={label} id={id} error={error} helper={helper} hideLabel={hideLabel}>
      <div class={cx('control', trailing ? 'control-trailing' : null, shake ? (shake % 2 ? 'shake-a' : 'shake-b') : null)}>
        <input
          id={id}
          ref={inputRef}
          class="input"
          value={value}
          onInput={(e) => onValue(e.currentTarget.value)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error || helper ? `${id}-msg` : undefined}
          {...(rest as object)}
        />
        {trailing}
      </div>
    </FieldFrame>
  );
}

/** Passphrase or token input with the show/hide eye. */
export function SecretField({ showLabel, hideText, ...rest }: TextFieldProps & { showLabel: string; hideText: string }) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      {...rest}
      type={shown ? 'text' : 'password'}
      autocapitalize="off"
      autocorrect="off"
      spellcheck={false}
      trailing={
        <button type="button" class="control-btn" aria-label={shown ? hideText : showLabel} aria-pressed={shown} onClick={() => setShown(!shown)}>
          <Icon icon={shown ? EyeOff : Eye} size={20} />
        </button>
      }
    />
  );
}

type TextAreaProps = Omit<ControlAttrs, 'type'> & {
  label: string;
  value: string;
  onValue: (v: string) => void;
  error?: string | null;
  helper?: ComponentChildren;
  hideLabel?: boolean;
  mono?: boolean;
};

/** Grows with its content from `rows` lines (default 3) to 12, then scrolls. */
export function TextArea({ label, value, onValue, error, helper, hideLabel, mono, rows = 3, id: given, ...rest }: TextAreaProps) {
  const auto = useId();
  const id = given ?? auto;
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <FieldFrame label={label} id={id} error={error} helper={helper} hideLabel={hideLabel}>
      <textarea
        id={id}
        ref={ref}
        class={cx('input textarea', mono && 'mono')}
        rows={rows}
        value={value}
        onInput={(e) => onValue(e.currentTarget.value)}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error || helper ? `${id}-msg` : undefined}
        {...(rest as object)}
      />
    </FieldFrame>
  );
}

export function SelectField<T extends string>({ label, value, options, onValue, hideLabel, id: given }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onValue: (v: T) => void;
  hideLabel?: boolean;
  id?: string;
}) {
  const auto = useId();
  const id = given ?? auto;
  return (
    <FieldFrame label={label} id={id} hideLabel={hideLabel}>
      <select id={id} class="input select" value={value} onChange={(e) => onValue(e.currentTarget.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </FieldFrame>
  );
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const THIS_YEAR = new Date().getFullYear();

/** Three native selects: Day, Month, Year. Any may stay on the dash. */
export function DateParts({ label, value, onValue, birthday, error, hideLabel, id: given }: {
  label: string;
  hideLabel?: boolean;
  value: string;
  onValue: (v: string) => void;
  birthday?: boolean;
  error?: string | null;
  id?: string;
}) {
  const auto = useId();
  const id = given ?? auto;
  const [parts, setParts] = useState<Parts>(() => splitDate(value));
  const last = useRef(value);
  if (value !== last.current) {
    // The value was replaced from outside (form reset): follow it.
    last.current = value;
    const next = splitDate(value);
    if (composeDate(parts, !!birthday) !== value) setParts(next);
  }
  const set = (patch: Partial<Parts>) => {
    const next = { ...parts, ...patch };
    setParts(next);
    const v = composeDate(next, !!birthday);
    last.current = v;
    onValue(v);
  };
  const years: number[] = [];
  for (let y = THIS_YEAR + (birthday ? 0 : 1); y >= 1900; y--) years.push(y);
  return (
    <div class={cx('field', error && 'field-error')} data-field={id} role="group" aria-labelledby={`${id}-label`}>
      <span class={cx('field-label', hideLabel && 'visually-hidden')} id={`${id}-label`}>{label}</span>
      <div class="date-parts">
        <select class="input select" aria-label={S.generic.day} value={parts.d} onChange={(e) => set({ d: e.currentTarget.value })}>
          <option value="">{S.generic.noDate}</option>
          {Array.from({ length: 31 }, (_, i) => <option key={i} value={pad2(i + 1)}>{i + 1}</option>)}
        </select>
        <select class="input select" aria-label={S.generic.month} value={parts.m} onChange={(e) => set({ m: e.currentTarget.value })}>
          <option value="">{S.generic.noDate}</option>
          {S.months.map((m, i) => <option key={m} value={pad2(i + 1)}>{m}</option>)}
        </select>
        <select class="input select" aria-label={S.generic.year} value={parts.y} onChange={(e) => set({ y: e.currentTarget.value })}>
          <option value="">{S.generic.noDate}</option>
          {years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
        </select>
      </div>
      {error && <p class="field-msg field-msg-error" role="status">{error}</p>}
    </div>
  );
}

export function Chip({ label, selected, onClick, count, onRemove, removeLabel }: {
  label: string;
  selected?: boolean;
  onClick?: () => void;
  count?: number;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  if (onRemove) {
    return (
      <span class="chip chip-tag">
        <span class="chip-label">{label}</span>
        <button type="button" class="chip-remove" aria-label={removeLabel ?? `${S.generic.remove} ${label}`} onClick={onRemove}>
          <Icon icon={X} size={16} />
        </button>
      </span>
    );
  }
  return (
    <button type="button" class={cx('chip', selected && 'chip-on')} aria-pressed={selected === undefined ? undefined : selected} onClick={onClick}>
      {selected && <Icon icon={Check} size={16} />}
      <span class="chip-label">{label}</span>
      {count !== undefined && <span class="chip-count">{count}</span>}
    </button>
  );
}

export function TagInput({ label, value, onValue, hideLabel }: { label: string; value: string[]; onValue: (tags: string[]) => void; hideLabel?: boolean }) {
  const id = useId();
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(',').map(normalizeTag).filter(Boolean);
    if (parts.length) onValue([...new Set([...value, ...parts])]);
    setText('');
  };
  const typed = fold(text.replace(/^#/, ''));
  const suggestions = store.tags.value
    .map(([t]) => t)
    .filter((t) => !value.includes(t) && (!typed || fold(t).includes(typed)))
    .slice(0, 8);
  return (
    <div class="field" data-field={id}>
      <label class={cx('field-label', hideLabel && 'visually-hidden')} for={id}>{label}</label>
      <div class="control tag-input">
        {value.map((t) => <Chip key={t} label={t} onRemove={() => onValue(value.filter((x) => x !== t))} />)}
        <input
          id={id}
          class="tag-input-text"
          value={text}
          autocapitalize="off"
          autocorrect="off"
          spellcheck={false}
          enterkeyhint="done"
          onInput={(e) => {
            const v = e.currentTarget.value;
            if (v.includes(',')) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) {
              onValue(value.slice(0, -1));
            }
          }}
          onBlur={() => add(text)}
        />
      </div>
      {suggestions.length > 0 && (
        <div class="chip-row chip-wrap">
          {suggestions.map((t) => <Chip key={t} label={t} onClick={() => onValue([...value, t])} />)}
        </div>
      )}
    </div>
  );
}

export function SearchField({ value, onValue, placeholder, inputRef, autofocus }: {
  value: string;
  onValue: (v: string) => void;
  placeholder: string;
  inputRef?: { current: HTMLInputElement | null };
  autofocus?: boolean;
}) {
  return (
    <div class="search">
      <Icon icon={Search} size={18} class="search-icon" />
      <input
        ref={inputRef}
        class="search-input"
        type="search"
        enterkeyhint="search"
        autocapitalize="off"
        autocorrect="off"
        spellcheck={false}
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        data-autofocus={autofocus ? '' : undefined}
        onInput={(e) => onValue(e.currentTarget.value)}
      />
      {value && (
        <button type="button" class="search-clear" aria-label={S.generic.clear} onClick={() => { onValue(''); inputRef?.current?.focus(); }}>
          <Icon icon={X} size={18} />
        </button>
      )}
    </div>
  );
}

export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" class="switch-row" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}>
      <span class="switch-label">{label}</span>
      <span class={cx('switch', checked && 'switch-on')} aria-hidden="true"><span class="switch-knob" /></span>
    </button>
  );
}

export function Checkbox({ label, checked, onChange, caption }: { label: ComponentChildren; checked: boolean; onChange: (on: boolean) => void; caption?: ComponentChildren }) {
  return (
    <label class="check-row">
      <input type="checkbox" class="check-input" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span class="check-box" aria-hidden="true">{checked && <Icon icon={Check} size={16} />}</span>
      <span class="check-text">
        <span class="check-label">{label}</span>
        {caption && <span class="check-caption">{caption}</span>}
      </span>
    </label>
  );
}

/** A 13 px label above a block of content: form groups and the sections of the person screen. */
export function Section({ label, children, class: cls }: { label: string; children: ComponentChildren; class?: string }) {
  return (
    <section class={cx('section', cls)}>
      <h2 class="section-label">{label}</h2>
      {children}
    </section>
  );
}

/** The hidden username field that lets password managers file the passphrase (section 5.5). */
export function VaultUsername() {
  return <input class="visually-hidden" type="text" name="username" autocomplete="username" value="Connect vault" readOnly tabIndex={-1} aria-hidden="true" />;
}

/** Scroll the first field with an error into view after a failed save. */
export function useScrollToError(error: unknown): { current: HTMLDivElement | null } {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!error) return;
    ref.current?.querySelector('.field-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [error]);
  return ref;
}
