// In-memory search over people. Rebuild the index whenever the data changes (2,000 people take a few ms).
import type { DateStr, ID, Person } from './model';

/** Case-, accent- and ligature-insensitive form used for matching and sorting. */
export function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd')
    .normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/\s+/g, ' ').trim();
}

export interface IndexEntry {
  id: ID;
  person: Person;
  name: string; // folded
  nameWords: string[];
  strong: string[]; // folded words of nickname, company, role
  tags: string[];
  hay: string; // every searchable field, folded, newline-separated
  digits: string; // phone digits, for number search
}

export function buildIndex(people: Person[]): IndexEntry[] {
  return people.map((p) => {
    const name = fold(p.name);
    const strong = fold([p.nickname, p.company, p.role].filter(Boolean).join(' ')).split(' ').filter(Boolean);
    const fields = [
      p.name, p.nickname, p.company, p.role, p.location, p.met?.place, p.met?.context, p.notes,
      ...p.tags, ...p.contacts.map((c) => c.value), ...p.contacts.map((c) => c.label),
    ];
    return {
      id: p.id,
      person: p,
      name,
      nameWords: name.split(' ').filter(Boolean),
      strong,
      tags: p.tags,
      hay: fields.filter(Boolean).map((f) => fold(f as string)).join('\n'),
      digits: p.contacts.filter((c) => c.kind === 'phone' || c.kind === 'whatsapp').map((c) => c.value.replace(/\D/g, '')).join(' '),
    };
  });
}

export type SortKey = 'name' | 'added' | 'contacted';

export interface Query {
  text: string;
  tags: string[]; // person must have all of these
  favorites: boolean;
  sort: SortKey;
}

function scoreTerm(e: IndexEntry, term: string): number {
  if (term.startsWith('#')) {
    const t = term.slice(1);
    if (!t) return 1;
    return e.tags.some((x) => fold(x) === t) ? 50 : e.tags.some((x) => fold(x).startsWith(t)) ? 30 : 0;
  }
  if (e.name.startsWith(term)) return 100;
  if (e.nameWords.some((w) => w.startsWith(term))) return 80;
  if (e.name.includes(term)) return 60;
  if (e.strong.some((w) => w.startsWith(term))) return 40;
  if (e.hay.includes(term)) return 10;
  const digits = term.replace(/\D/g, '');
  if (digits.length >= 3 && digits.length === term.replace(/[\s+()./-]/g, '').length && e.digits.includes(digits)) return 10;
  return 0;
}

const byName = (a: IndexEntry, b: IndexEntry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Returns matching people in display order. With text, best match first; without, by the chosen sort. */
export function runQuery(index: IndexEntry[], q: Query, lastContact: Map<ID, DateStr>): Person[] {
  const terms = fold(q.text).split(' ').filter(Boolean);
  const scored: { e: IndexEntry; score: number }[] = [];
  for (const e of index) {
    if (q.favorites && !e.person.favorite) continue;
    if (q.tags.length && !q.tags.every((t) => e.tags.includes(t))) continue;
    let score = 0;
    let ok = true;
    for (const t of terms) {
      const s = scoreTerm(e, t);
      if (s === 0) { ok = false; break; }
      score += s;
    }
    if (ok) scored.push({ e, score });
  }
  if (terms.length) {
    scored.sort((a, b) => b.score - a.score || byName(a.e, b.e));
  } else if (q.sort === 'added') {
    scored.sort((a, b) => b.e.person.createdAt - a.e.person.createdAt || byName(a.e, b.e));
  } else if (q.sort === 'contacted') {
    scored.sort((a, b) => {
      const x = lastContact.get(a.e.id) ?? '';
      const y = lastContact.get(b.e.id) ?? '';
      return x === y ? byName(a.e, b.e) : x < y ? 1 : -1; // never-contacted ('') sorts last
    });
  } else {
    scored.sort((a, b) => byName(a.e, b.e));
  }
  return scored.map((s) => s.e.person);
}

/** Section letter for the A–Z index: 'A'..'Z', or '#' for anything else. */
export function sectionLetter(name: string): string {
  const c = fold(name).charAt(0).toUpperCase();
  return c >= 'A' && c <= 'Z' ? c : '#';
}

/** Up to two initials for the monogram tile: first letters of the first and last name words. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = [...words[0]!][0]!;
  const last = words.length > 1 ? [...words[words.length - 1]!][0]! : '';
  return (first + last).toUpperCase();
}

/** Stable 0..7 bucket from an id, for the monogram tint. */
export function tintIndex(id: ID): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % 8;
}
