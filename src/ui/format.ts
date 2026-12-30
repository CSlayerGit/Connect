// Pure display and form helpers. No DOM, no store: covered by tests/ui.test.ts.
import type { DateStr, Person } from '../lib/model';
import type { PersonDraft, DueItem, BirthdayItem } from '../lib/people';
import type { SortKey } from '../lib/search';
import { dateOf, formatDay, formatPartialDate, relativeDay } from '../lib/dates';
import { S } from './strings';

/** "{role} at {company}", or whichever of the two exists. */
export function workLine(p: Pick<Person, 'role' | 'company'>): string | null {
  if (p.role && p.company) return S.people.roleAt(p.role, p.company);
  return p.role ?? p.company ?? null;
}

/** Second line of a row on the People tab (section 12.4). Null means the name centres on its own. */
export function secondLine(p: Person, sort: SortKey, lastContact: DateStr | undefined, today: DateStr): string | null {
  if (sort === 'contacted') return lastContact ? S.people.lastContact(relativeDay(lastContact, today)) : S.people.noContact;
  if (sort === 'added') return S.people.added(relativeDay(dateOf(p.createdAt), today));
  const work = workLine(p);
  if (work) return work;
  const story = p.met?.context?.split('\n')[0]?.trim();
  if (story) return story;
  if (p.met?.place) return S.people.metIn(p.met.place);
  if (p.tags.length) return p.tags.slice(0, 3).join(', ');
  return null;
}

/** "May 2024 in Lisbon", using whichever parts exist. */
export function metSentence(met: Person['met']): string | null {
  const date = met?.date ? formatPartialDate(met.date) : null;
  if (date && met?.place) return S.person.metDatePlace(date, met.place);
  if (date) return date;
  if (met?.place) return S.person.metPlace(met.place);
  return null;
}

export function dueText(item: Pick<DueItem, 'overdueDays'>): string {
  return item.overdueDays <= 0 ? S.person.dueToday : S.person.overdue(item.overdueDays);
}

export function birthdayLine(b: Pick<BirthdayItem, 'date' | 'inDays' | 'turns'>, today: DateStr): string {
  const when = b.inDays === 0 ? S.today.bToday : b.inDays === 1 ? S.today.bTomorrow : S.today.bIn(formatDay(b.date, today), b.inDays);
  return b.turns !== null && b.turns > 0 ? `${when}, ${S.person.turns(b.turns)}` : when;
}

export type Strength = 'short' | 'okay' | 'strong';
export function passphraseStrength(passphrase: string): Strength {
  const n = [...passphrase].length;
  return n < 12 ? 'short' : n < 18 ? 'okay' : 'strong';
}
export const strengthLine = (s: Strength): string =>
  s === 'short' ? S.setup.strengthShort : s === 'okay' ? S.setup.strengthOkay : S.setup.strengthStrong;

export interface Parts {
  d: string; // '' or '01'..'31'
  m: string; // '' or '01'..'12'
  y: string; // '' or 'YYYY'
}

/** A value cleanDraft() rejects, so an incomplete combination shows "That date is not valid." under the field. */
export const INCOMPLETE = '?';

/** Day, month and year selects -> stored date. '' when all three are on the dash. */
export function composeDate(p: Parts, birthday: boolean): string {
  if (!p.d && !p.m && !p.y) return '';
  if (birthday) {
    if (!p.d || !p.m) return INCOMPLETE;
    return p.y ? `${p.y}-${p.m}-${p.d}` : `--${p.m}-${p.d}`;
  }
  if (!p.y) return INCOMPLETE;
  if (p.d && !p.m) return INCOMPLETE;
  return p.d ? `${p.y}-${p.m}-${p.d}` : p.m ? `${p.y}-${p.m}` : p.y;
}

export function splitDate(v: string | undefined): Parts {
  if (!v) return { d: '', m: '', y: '' };
  if (v.startsWith('--')) return { d: v.slice(5, 7), m: v.slice(2, 4), y: '' };
  return { y: v.slice(0, 4), m: v.slice(5, 7), d: v.slice(8, 10) };
}

/** The editable fields of a person, as the edit form holds them. */
export function toDraft(p: Person): PersonDraft {
  return {
    name: p.name,
    nickname: p.nickname ?? '',
    company: p.company ?? '',
    role: p.role ?? '',
    location: p.location ?? '',
    met: { date: p.met?.date ?? '', place: p.met?.place ?? '', context: p.met?.context ?? '' },
    tags: [...p.tags],
    contacts: p.contacts.map((c) => ({ kind: c.kind, value: c.value, label: c.label ?? '' })),
    birthday: p.birthday ?? '',
    notes: p.notes ?? '',
    links: p.links.map((l) => ({ ...l })),
    cadenceDays: p.cadenceDays,
    snoozeUntil: p.snoozeUntil,
    favorite: p.favorite,
  };
}

/** First word of a name, for "Met through {first name}". */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** Toggle membership, keeping order. */
export function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

/** "Synced 3 minutes ago" wording for the Sync row and page. */
export function timeAgo(ts: number, now: number): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return S.settings.justNow;
  const m = Math.round(s / 60);
  if (m < 60) return S.settings.minutesAgo(m);
  const h = Math.round(m / 60);
  if (h < 24) return S.settings.hoursAgo(h);
  return S.settings.daysAgo(Math.round(h / 24));
}

/** A file name that is safe on every platform: letters, digits, spaces, dots, dashes, underscores. */
export function fileSafe(name: string): string {
  const s = name.normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return s || S.person.contact.toLowerCase();
}

/** True when the text is a contacts file (after any byte-order mark and white space). */
export const looksLikeVCard = (text: string): boolean => /^\uFEFF?\s*BEGIN:VCARD/i.test(text);

/** Recovery key laid out four groups per line. */
export function recoveryLines(key: string): string[] {
  const groups = key.split('-');
  const lines: string[] = [];
  for (let i = 0; i < groups.length; i += 4) lines.push(groups.slice(i, i + 4).join('-'));
  return lines;
}

/** "Source code" link for a *.github.io address, else null. */
export function sourceUrl(host: string, path: string): string | null {
  const m = /^([a-z0-9-]+)\.github\.io$/i.exec(host);
  const seg = path.split('/').filter(Boolean)[0];
  return m && seg ? `https://github.com/${m[1]}/${seg}` : null;
}
