// vCard 2.1 / 3.0 / 4.0 import (the subset phones export) and vCard 3.0 export.
import type { ContactKind, ContactMethod, Person } from './model';
import type { PersonDraft } from './people';
import { fold } from './search';
import { isBirthday } from './dates';

interface Line {
  name: string;
  params: Record<string, string[]>;
  value: string;
}

function decodeQuotedPrintable(s: string, charset: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(s.charCodeAt(i) & 0xff);
    }
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  }
}

/** Split on an unescaped separator and unescape each part (\n, \, \; \\). */
function splitValue(v: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!;
    if (c === '\\' && i + 1 < v.length) {
      const n = v[++i]!;
      cur += n === 'n' || n === 'N' ? '\n' : n;
    } else if (c === sep) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}
const unescape = (v: string) => splitValue(v, '\u0000').join('');

function parseLines(text: string): Line[] {
  // Two kinds of continuation, handled in one pass over the physical lines:
  //  - vCard 2.1 quoted-printable soft break: a QP line ending in "=" continues verbatim on the next line;
  //  - RFC folding: a line starting with a space or tab continues the previous line (drop that one character).
  const raw: string[] = [];
  let softBreak = false;
  for (const phys of text.replace(/\r\n?/g, '\n').split('\n')) {
    const last = raw.length - 1;
    if (softBreak) raw[last] = raw[last]!.slice(0, -1) + phys;
    else if (/^[ \t]/.test(phys) && last >= 0) raw[last] += phys.slice(1);
    else raw.push(phys);
    const cur = raw[raw.length - 1]!;
    softBreak = cur.endsWith('=') && /^[^:]*QUOTED-PRINTABLE[^:]*:/i.test(cur);
  }
  const lines: Line[] = [];
  for (const l of raw) {
    const colon = l.indexOf(':');
    if (colon < 1) continue;
    const head = l.slice(0, colon).split(';');
    const name = head[0]!.replace(/^[^.]*\./, '').toUpperCase(); // drop "item1." group prefix
    const params: Record<string, string[]> = {};
    for (const p of head.slice(1)) {
      const eq = p.indexOf('=');
      const key = (eq < 0 ? 'TYPE' : p.slice(0, eq)).toUpperCase(); // vCard 2.1 bare params are types
      const val = (eq < 0 ? p : p.slice(eq + 1)).replace(/^"|"$/g, '');
      (params[key] ??= []).push(...val.split(',').map((x) => x.toUpperCase()));
    }
    let value = l.slice(colon + 1);
    if (params.ENCODING?.includes('QUOTED-PRINTABLE') || params.TYPE?.includes('QUOTED-PRINTABLE')) {
      value = decodeQuotedPrintable(value, (params.CHARSET?.[0] ?? 'utf-8').toLowerCase());
    }
    lines.push({ name, params, value });
  }
  return lines;
}

const TYPE_LABELS: Record<string, string> = { CELL: 'mobile', HOME: 'home', WORK: 'work', MAIN: 'main', IPHONE: 'mobile' };
function labelOf(l: Line): string | undefined {
  for (const t of l.params.TYPE ?? []) if (TYPE_LABELS[t]) return TYPE_LABELS[t];
  return undefined;
}

function urlKind(url: string): ContactKind {
  const u = url.toLowerCase();
  if (u.includes('linkedin.com')) return 'linkedin';
  if (u.includes('instagram.com')) return 'instagram';
  if (u.includes('twitter.com') || /\/\/(www\.)?x\.com\//.test(u)) return 'x';
  if (u.includes('t.me/')) return 'telegram';
  if (u.includes('wa.me/')) return 'whatsapp';
  return 'website';
}

function birthday(v: string): string | undefined {
  const s = v.trim().split('T')[0]!;
  let out: string | undefined;
  if (/^\d{8}$/.test(s)) out = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out = s;
  else if (/^--\d{4}$/.test(s)) out = `--${s.slice(2, 4)}-${s.slice(4, 6)}`;
  else if (/^--\d{2}-\d{2}$/.test(s)) out = s;
  if (out && out.startsWith('1604-')) out = '--' + out.slice(5); // Apple's "no year" marker
  return out && isBirthday(out) ? out : undefined;
}

/** Returns one draft per card that has a usable name. Never throws on malformed input. */
export function parseVCards(text: string): PersonDraft[] {
  const drafts: PersonDraft[] = [];
  let card: Line[] | null = null;
  for (const l of parseLines(text)) {
    if (l.name === 'BEGIN' && l.value.trim().toUpperCase() === 'VCARD') card = [];
    else if (l.name === 'END' && l.value.trim().toUpperCase() === 'VCARD') {
      if (card) {
        const d = toDraft(card);
        if (d) drafts.push(d);
      }
      card = null;
    } else card?.push(l);
  }
  return drafts;
}

function toDraft(lines: Line[]): PersonDraft | null {
  const first = (n: string) => lines.find((l) => l.name === n);
  let name = unescape(first('FN')?.value ?? '').trim();
  const n = first('N');
  if (!name && n) {
    const [family = '', given = '', additional = ''] = splitValue(n.value, ';');
    name = [given, additional, family].map((x) => x.trim()).filter(Boolean).join(' ');
  }
  const org = splitValue(first('ORG')?.value ?? '', ';')[0]?.trim() ?? '';
  if (!name) name = org;
  if (!name) return null;
  const contacts: ContactMethod[] = [];
  const push = (kind: ContactKind, value: string, label?: string) => {
    const v = value.trim();
    if (v && !contacts.some((c) => c.kind === kind && c.value === v)) contacts.push(label ? { kind, value: v, label } : { kind, value: v });
  };
  for (const l of lines) {
    if (l.name === 'TEL') push('phone', unescape(l.value).replace(/^tel:/i, ''), labelOf(l));
    else if (l.name === 'EMAIL') push('email', unescape(l.value).replace(/^mailto:/i, ''), labelOf(l));
    else if (l.name === 'URL') { const u = unescape(l.value); push(urlKind(u), u); }
    else if (l.name === 'X-SOCIALPROFILE') { const u = unescape(l.value); if (/^https?:/i.test(u)) push(urlKind(u), u); }
    else if (l.name === 'ADR') {
      push('address', splitValue(l.value, ';').map((x) => x.replace(/\n/g, ', ').trim()).filter(Boolean).join(', '), labelOf(l));
    }
  }
  const draft: PersonDraft = { name, contacts };
  const nick = unescape(first('NICKNAME')?.value ?? '').trim();
  const title = unescape(first('TITLE')?.value ?? '').trim();
  const note = unescape(first('NOTE')?.value ?? '').trim();
  const bday = birthday(first('BDAY')?.value ?? '');
  if (nick) draft.nickname = nick;
  if (org && org !== name) draft.company = org;
  if (title) draft.role = title;
  if (note) draft.notes = note;
  if (bday) draft.birthday = bday;
  return draft;
}

const digits = (s: string) => s.replace(/\D/g, '');

/** True when `draft` is already in `existing`: same name and (a shared email or phone, or neither side has any). */
export function isDuplicate(draft: PersonDraft, existing: Person[]): boolean {
  const name = fold(draft.name);
  const keys = (cs: ContactMethod[] = []) => new Set(cs.flatMap((c) =>
    c.kind === 'email' ? ['e:' + c.value.toLowerCase()] : c.kind === 'phone' && digits(c.value).length >= 6 ? ['p:' + digits(c.value).slice(-9)] : []));
  const mine = keys(draft.contacts);
  return existing.some((p) => {
    if (fold(p.name) !== name) return false;
    const theirs = keys(p.contacts);
    if (mine.size === 0 || theirs.size === 0) return true;
    for (const k of mine) if (theirs.has(k)) return true;
    return false;
  });
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

/** vCard 3.0 for sharing one person. History, tags and links are never included. */
export function toVCard(p: Person): string {
  const out = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${esc(p.name)}`];
  const words = p.name.trim().split(/\s+/);
  const family = words.length > 1 ? words[words.length - 1]! : '';
  const given = words.length > 1 ? words.slice(0, -1).join(' ') : words[0]!;
  out.push(`N:${esc(family)};${esc(given)};;;`);
  if (p.nickname) out.push(`NICKNAME:${esc(p.nickname)}`);
  if (p.company) out.push(`ORG:${esc(p.company)}`);
  if (p.role) out.push(`TITLE:${esc(p.role)}`);
  for (const c of p.contacts) {
    if (c.kind === 'phone' || c.kind === 'whatsapp') out.push(`TEL;TYPE=CELL:${esc(c.value)}`);
    else if (c.kind === 'email') out.push(`EMAIL;TYPE=INTERNET:${esc(c.value)}`);
    else if (c.kind === 'address') out.push(`ADR:;;${esc(c.value)};;;;`);
    else if (/^https?:\/\//i.test(c.value)) out.push(`URL:${esc(c.value)}`);
  }
  if (p.birthday) out.push(`BDAY:${p.birthday}`);
  out.push('END:VCARD');
  return out.join('\r\n') + '\r\n';
}
