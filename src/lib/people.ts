// Pure operations on VaultData. Every function returns a new VaultData; nothing is mutated.
// `ts` always comes from Session.now(). Unknown fields on existing records are preserved by spreading.
import {
  type ContactMethod, type ID, type Interaction, type InteractionKind, type Person, type PersonLink, type VaultData,
  type DateStr, CONTACT_KINDS, INTERACTION_KINDS, LINK_KINDS, personTombstone, interactionTombstone,
} from './model';
import { addDays, dateOf, isBirthday, isDateStr, isPartialDate, nextBirthday, diffDays } from './dates';

export const LIMITS = {
  name: 120, short: 120, place: 160, context: 500, notes: 20000, tag: 32, tags: 20,
  contacts: 20, contactValue: 300, label: 40, links: 50, linkNote: 120, interactionNote: 5000, interactionPeople: 50,
};
export const CADENCES = [14, 30, 90, 182, 365] as const;

export class ValidationError extends Error {
  constructor(public field: string, message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export const newId = (): ID => crypto.randomUUID();

/** Tags are lower-case, single-spaced, without a leading '#'. Returns '' when nothing is left. */
export function normalizeTag(raw: string): string {
  return raw.normalize('NFC').replace(/^[#\s]+/, '').replace(/[\s,]+/g, ' ').trim().toLowerCase().slice(0, LIMITS.tag);
}

const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.normalize('NFC').replace(/[ \t]+/g, ' ').trim().slice(0, max);
  return t === '' ? undefined : t;
};
const multiline = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
  return t === '' ? undefined : t;
};

/** Everything the edit form can set. */
export interface PersonDraft {
  name: string;
  nickname?: string;
  company?: string;
  role?: string;
  location?: string;
  met?: { date?: string; place?: string; context?: string };
  tags?: string[];
  contacts?: ContactMethod[];
  birthday?: string;
  notes?: string;
  links?: PersonLink[];
  cadenceDays?: number;
  snoozeUntil?: string;
  favorite?: boolean;
}

/** Trim, drop empties, validate. Throws ValidationError naming the first bad field. */
export function cleanDraft(d: PersonDraft, selfId?: ID): Omit<Person, 'id' | 'createdAt' | 'updatedAt'> {
  const name = text(d.name, LIMITS.name);
  if (!name) throw new ValidationError('name', 'Enter a name.');
  if (d.met?.date && !isPartialDate(d.met.date)) throw new ValidationError('met.date', 'That date is not valid.');
  if (d.birthday && !isBirthday(d.birthday)) throw new ValidationError('birthday', 'That birthday is not valid.');
  if (d.snoozeUntil && !isDateStr(d.snoozeUntil)) throw new ValidationError('snoozeUntil', 'That date is not valid.');
  if (d.cadenceDays !== undefined && !(Number.isInteger(d.cadenceDays) && d.cadenceDays >= 1 && d.cadenceDays <= 3650)) {
    throw new ValidationError('cadenceDays', 'Choose how often to stay in touch.');
  }
  const tags = [...new Set((d.tags ?? []).map(normalizeTag).filter(Boolean))].slice(0, LIMITS.tags);
  const contacts: ContactMethod[] = [];
  for (const c of (d.contacts ?? []).slice(0, LIMITS.contacts)) {
    const value = text(c.value, LIMITS.contactValue);
    if (!value) continue;
    const kind = CONTACT_KINDS.includes(c.kind) ? c.kind : 'other';
    const label = text(c.label, LIMITS.label);
    contacts.push(label ? { kind, value, label } : { kind, value });
  }
  const seen = new Set<string>();
  const links: PersonLink[] = [];
  for (const l of (d.links ?? []).slice(0, LIMITS.links)) {
    if (typeof l.to !== 'string' || l.to === selfId) continue;
    const kind = LINK_KINDS.includes(l.kind) ? l.kind : 'other';
    if (seen.has(l.to + '|' + kind)) continue;
    seen.add(l.to + '|' + kind);
    const note = text(l.note, LIMITS.linkNote);
    links.push(note ? { to: l.to, kind, note } : { to: l.to, kind });
  }
  const met = {
    date: d.met?.date || undefined,
    place: text(d.met?.place, LIMITS.place),
    context: multiline(d.met?.context, LIMITS.context),
  };
  const out: Omit<Person, 'id' | 'createdAt' | 'updatedAt'> = { name, tags, contacts, links };
  const nickname = text(d.nickname, LIMITS.short);
  const company = text(d.company, LIMITS.short);
  const role = text(d.role, LIMITS.short);
  const location = text(d.location, LIMITS.short);
  const notes = multiline(d.notes, LIMITS.notes);
  if (nickname) out.nickname = nickname;
  if (company) out.company = company;
  if (role) out.role = role;
  if (location) out.location = location;
  if (met.date || met.place || met.context) out.met = JSON.parse(JSON.stringify(met));
  if (d.birthday) out.birthday = d.birthday;
  if (notes) out.notes = notes;
  if (d.cadenceDays !== undefined) out.cadenceDays = d.cadenceDays;
  if (d.snoozeUntil) out.snoozeUntil = d.snoozeUntil;
  if (d.favorite) out.favorite = true;
  return out;
}

const DRAFT_KEYS = ['name', 'nickname', 'company', 'role', 'location', 'met', 'tags', 'contacts', 'birthday', 'notes', 'links', 'cadenceDays', 'snoozeUntil', 'favorite'] as const;

const withPerson = (data: VaultData, p: Person): VaultData => ({ ...data, people: { ...data.people, [p.id]: p } });
const withInteraction = (data: VaultData, i: Interaction): VaultData => ({ ...data, interactions: { ...data.interactions, [i.id]: i } });

export function createPerson(data: VaultData, draft: PersonDraft, ts: number): { data: VaultData; id: ID } {
  const id = newId();
  const p: Person = { id, createdAt: ts, updatedAt: ts, ...cleanDraft(draft, id) };
  return { data: withPerson(data, p), id };
}

/** Replaces all editable fields with the draft; keeps id, createdAt and any fields this app version does not know. */
export function updatePerson(data: VaultData, id: ID, draft: PersonDraft, ts: number): VaultData {
  const old = data.people[id];
  if (!old || old.deletedAt !== undefined) throw new ValidationError('id', 'This person no longer exists.');
  const kept: Record<string, unknown> = { ...old };
  for (const k of DRAFT_KEYS) delete kept[k];
  return withPerson(data, { ...(kept as unknown as Person), ...cleanDraft(draft, id), updatedAt: ts });
}

/** Small in-place changes (favourite star, snooze, cadence) without going through the whole form. */
export function patchPerson(data: VaultData, id: ID, patch: Partial<Pick<Person, 'favorite' | 'snoozeUntil' | 'cadenceDays'>>, ts: number): VaultData {
  const old = data.people[id];
  if (!old || old.deletedAt !== undefined) return data;
  const next: Person = { ...old, ...patch, updatedAt: ts };
  for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
    if (patch[k] === undefined || patch[k] === false) delete next[k];
  }
  return withPerson(data, next);
}

/** Tombstones the person, removes them from history entries and from other people's links. */
export function deletePerson(data: VaultData, id: ID, ts: number): VaultData {
  const p = data.people[id];
  if (!p || p.deletedAt !== undefined) return data;
  const people = { ...data.people, [id]: personTombstone(p, ts) };
  for (const other of Object.values(data.people)) {
    if (other.id !== id && other.deletedAt === undefined && other.links.some((l) => l.to === id)) {
      people[other.id] = { ...other, links: other.links.filter((l) => l.to !== id), updatedAt: ts };
    }
  }
  const interactions = { ...data.interactions };
  for (const i of Object.values(data.interactions)) {
    if (i.deletedAt !== undefined || !i.people.includes(id)) continue;
    const rest = i.people.filter((x) => x !== id);
    interactions[i.id] = rest.length === 0 ? interactionTombstone(i, ts) : { ...i, people: rest, updatedAt: ts };
  }
  return { ...data, people, interactions };
}

export interface InteractionDraft {
  date: string;
  kind: InteractionKind;
  people: ID[];
  note?: string;
}

function cleanInteraction(data: VaultData, d: InteractionDraft): Pick<Interaction, 'date' | 'kind' | 'people' | 'note'> {
  if (!isDateStr(d.date)) throw new ValidationError('date', 'Choose a date.');
  const people = [...new Set(d.people)].filter((id) => data.people[id] && data.people[id]!.deletedAt === undefined).slice(0, LIMITS.interactionPeople);
  if (people.length === 0) throw new ValidationError('people', 'Choose at least one person.');
  const kind = INTERACTION_KINDS.includes(d.kind) ? d.kind : 'other';
  const note = multiline(d.note, LIMITS.interactionNote);
  return note ? { date: d.date, kind, people, note } : { date: d.date, kind, people };
}

export function createInteraction(data: VaultData, draft: InteractionDraft, ts: number): { data: VaultData; id: ID } {
  const id = newId();
  return { data: withInteraction(data, { id, createdAt: ts, updatedAt: ts, ...cleanInteraction(data, draft) }), id };
}

export function updateInteraction(data: VaultData, id: ID, draft: InteractionDraft, ts: number): VaultData {
  const old = data.interactions[id];
  if (!old || old.deletedAt !== undefined) throw new ValidationError('id', 'This entry no longer exists.');
  const kept: Record<string, unknown> = { ...old };
  delete kept.note;
  return withInteraction(data, { ...(kept as unknown as Interaction), ...cleanInteraction(data, draft), updatedAt: ts });
}

export function deleteInteraction(data: VaultData, id: ID, ts: number): VaultData {
  const i = data.interactions[id];
  if (!i || i.deletedAt !== undefined) return data;
  return withInteraction(data, interactionTombstone(i, ts));
}

/** Rename a tag everywhere; renaming onto an existing tag merges the two. `to` = '' deletes the tag. */
export function renameTag(data: VaultData, from: string, to: string, ts: number): VaultData {
  const target = normalizeTag(to);
  const people = { ...data.people };
  let changed = false;
  for (const p of Object.values(data.people)) {
    if (p.deletedAt !== undefined || !p.tags.includes(from)) continue;
    const tags = [...new Set(p.tags.map((t) => (t === from ? target : t)).filter(Boolean))];
    people[p.id] = { ...p, tags, updatedAt: ts };
    changed = true;
  }
  return changed ? { ...data, people } : data;
}

/**
 * Undo one local change. `before` and `after` are the data just before and just after that change;
 * `current` is the data now (it may already contain later merges from other devices).
 * Only the records that change touched are put back, with a fresh timestamp so the undo wins everywhere.
 */
export function undoChange(current: VaultData, before: VaultData, after: VaultData, ts: number): VaultData {
  const people = { ...current.people };
  for (const id of new Set([...Object.keys(before.people), ...Object.keys(after.people)])) {
    if (before.people[id] === after.people[id]) continue;
    const old = before.people[id];
    const cur = current.people[id];
    if (old) people[id] = { ...old, updatedAt: ts };
    else if (cur && cur.deletedAt === undefined) people[id] = personTombstone(cur, ts);
  }
  const interactions = { ...current.interactions };
  for (const id of new Set([...Object.keys(before.interactions), ...Object.keys(after.interactions)])) {
    if (before.interactions[id] === after.interactions[id]) continue;
    const old = before.interactions[id];
    const cur = current.interactions[id];
    if (old) interactions[id] = { ...old, updatedAt: ts };
    else if (cur && cur.deletedAt === undefined) interactions[id] = interactionTombstone(cur, ts);
  }
  return { ...current, people, interactions };
}

// ---------------------------------------------------------------- derived views (never stored)

export const livePeople = (data: VaultData): Person[] => Object.values(data.people).filter((p) => p.deletedAt === undefined);
export const liveInteractions = (data: VaultData): Interaction[] => Object.values(data.interactions).filter((i) => i.deletedAt === undefined);

/** Tag -> number of people, most used first, then alphabetical. */
export function tagCounts(data: VaultData): [string, number][] {
  const m = new Map<string, number>();
  for (const p of livePeople(data)) for (const t of p.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Person -> date of the most recent history entry that is not in the future. */
export function lastContactMap(data: VaultData, todayStr: DateStr): Map<ID, DateStr> {
  const m = new Map<ID, DateStr>();
  for (const i of liveInteractions(data)) {
    if (i.date > todayStr) continue;
    for (const id of i.people) if ((m.get(id) ?? '') < i.date) m.set(id, i.date);
  }
  return m;
}

/** Newest first; entries on the same day keep the order they were written, newest first. */
export function interactionsFor(data: VaultData, personId: ID): Interaction[] {
  return liveInteractions(data).filter((i) => i.people.includes(personId))
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
}

/** People whose links point at `personId`. */
export function backlinks(data: VaultData, personId: ID): { from: Person; link: PersonLink }[] {
  const out: { from: Person; link: PersonLink }[] = [];
  for (const p of livePeople(data)) for (const l of p.links) if (l.to === personId) out.push({ from: p, link: l });
  return out.sort((a, b) => a.from.name.localeCompare(b.from.name));
}

export interface DueItem {
  person: Person;
  lastContact: DateStr | null;
  dueOn: DateStr;
  overdueDays: number; // 0 = due today
}

/** People with a cadence whose next contact date has arrived, most overdue first. Snoozed people are hidden. */
export function dueList(data: VaultData, todayStr: DateStr): DueItem[] {
  const last = lastContactMap(data, todayStr);
  const out: DueItem[] = [];
  for (const p of livePeople(data)) {
    if (!p.cadenceDays) continue;
    if (p.snoozeUntil && p.snoozeUntil > todayStr) continue;
    const lastContact = last.get(p.id) ?? null;
    const dueOn = addDays(lastContact ?? dateOf(p.createdAt), p.cadenceDays);
    if (dueOn > todayStr) continue;
    out.push({ person: p, lastContact, dueOn, overdueDays: diffDays(dueOn, todayStr) });
  }
  return out.sort((a, b) => b.overdueDays - a.overdueDays || a.person.name.localeCompare(b.person.name));
}

export interface BirthdayItem {
  person: Person;
  date: DateStr;
  inDays: number;
  turns: number | null;
}

export function upcomingBirthdays(data: VaultData, todayStr: DateStr, windowDays = 30): BirthdayItem[] {
  const out: BirthdayItem[] = [];
  for (const p of livePeople(data)) {
    if (!p.birthday) continue;
    const n = nextBirthday(p.birthday, todayStr);
    const inDays = diffDays(todayStr, n.date);
    if (inDays <= windowDays) out.push({ person: p, date: n.date, inDays, turns: n.turns });
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.person.name.localeCompare(b.person.name));
}
