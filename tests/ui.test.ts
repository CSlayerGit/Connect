import { describe, it, expect } from 'vitest';
import type { Person } from '../src/lib/model';
import {
  INCOMPLETE, birthdayLine, composeDate, dueText, fileSafe, firstName, looksLikeVCard, metSentence, passphraseStrength,
  recoveryLines, secondLine, sourceUrl, splitDate, timeAgo, toDraft, toggle, workLine,
} from '../src/ui/format';
import { cleanDraft } from '../src/lib/people';
import { isBirthday, isPartialDate } from '../src/lib/dates';
import { S, SYNC_MESSAGE } from '../src/ui/strings';

const person = (over: Partial<Person> = {}): Person => ({
  id: 'p1', createdAt: Date.UTC(2026, 11, 1, 12), updatedAt: Date.UTC(2026, 11, 1, 12), name: 'Ada Example', tags: [], contacts: [], links: [], ...over,
});

describe('ui format helpers', () => {
  it('joins role and company with words', () => {
    expect(workLine({ role: 'Designer', company: 'Acme' })).toBe('Designer at Acme');
    expect(workLine({ role: 'Designer' })).toBe('Designer');
    expect(workLine({ company: 'Acme' })).toBe('Acme');
    expect(workLine({})).toBeNull();
  });

  it('picks the second line of a people row in the order of section 12.4', () => {
    const today = '2026-12-30';
    expect(secondLine(person({ role: 'Coach', company: 'Boulderwelt', met: { context: 'x' } }), 'name', undefined, today)).toBe('Coach at Boulderwelt');
    expect(secondLine(person({ met: { context: 'Design meetup\nsecond line', place: 'Lisbon' } }), 'name', undefined, today)).toBe('Design meetup');
    expect(secondLine(person({ met: { place: 'Lisbon' } }), 'name', undefined, today)).toBe('Met in Lisbon');
    expect(secondLine(person({ tags: ['a', 'b', 'c', 'd'] }), 'name', undefined, today)).toBe('a, b, c');
    expect(secondLine(person(), 'name', undefined, today)).toBeNull();
    expect(secondLine(person({ role: 'Coach' }), 'contacted', '2026-12-29', today)).toBe('Last contact yesterday');
    expect(secondLine(person(), 'contacted', undefined, today)).toBe('No contact yet');
    expect(secondLine(person(), 'added', undefined, today)).toMatch(/^Added \d+ (days|weeks) ago$/);
  });

  it('builds the "how you met" sentence from whichever parts exist', () => {
    expect(metSentence({ date: '2024-05', place: 'Lisbon' })).toBe('May 2024 in Lisbon');
    expect(metSentence({ date: '2024' })).toBe('2024');
    expect(metSentence({ place: 'Lisbon' })).toBe('In Lisbon');
    expect(metSentence({ context: 'only a story' })).toBeNull();
    expect(metSentence(undefined)).toBeNull();
  });

  it('words due and birthday lines', () => {
    expect(dueText({ overdueDays: 0 })).toBe('Due today');
    expect(dueText({ overdueDays: 1 })).toBe('Overdue by 1 day');
    expect(dueText({ overdueDays: 12 })).toBe('Overdue by 12 days');
    expect(birthdayLine({ date: '2026-12-30', inDays: 0, turns: 30 }, '2026-12-30')).toBe('Today, turns 30');
    expect(birthdayLine({ date: '2026-12-31', inDays: 1, turns: null }, '2026-12-30')).toBe('Tomorrow');
    expect(birthdayLine({ date: '2027-01-03', inDays: 4, turns: 37 }, '2026-12-30')).toBe('Sun 3 Jan 2027, in 4 days, turns 37');
  });

  it('grades passphrase length in three steps', () => {
    expect(passphraseStrength('12345678901')).toBe('short');
    expect(passphraseStrength('123456789012')).toBe('okay');
    expect(passphraseStrength('12345678901234567')).toBe('okay');
    expect(passphraseStrength('123456789012345678')).toBe('strong');
  });

  it('composes dates from day, month and year selects', () => {
    expect(composeDate({ d: '', m: '', y: '' }, false)).toBe('');
    expect(composeDate({ d: '', m: '', y: '2024' }, false)).toBe('2024');
    expect(composeDate({ d: '', m: '05', y: '2024' }, false)).toBe('2024-05');
    expect(composeDate({ d: '03', m: '05', y: '2024' }, false)).toBe('2024-05-03');
    expect(composeDate({ d: '03', m: '05', y: '' }, false)).toBe(INCOMPLETE);
    expect(composeDate({ d: '03', m: '', y: '2024' }, false)).toBe(INCOMPLETE);
    expect(composeDate({ d: '03', m: '05', y: '' }, true)).toBe('--05-03');
    expect(composeDate({ d: '29', m: '02', y: '' }, true)).toBe('--02-29');
    expect(composeDate({ d: '03', m: '05', y: '1990' }, true)).toBe('1990-05-03');
    expect(composeDate({ d: '', m: '', y: '1990' }, true)).toBe(INCOMPLETE);
    expect(isPartialDate(INCOMPLETE)).toBe(false);
    expect(isBirthday(INCOMPLETE)).toBe(false);
    for (const v of ['2024', '2024-05', '2024-05-03']) expect(composeDate(splitDate(v), false)).toBe(v);
    for (const v of ['--05-03', '1990-05-03']) expect(composeDate(splitDate(v), true)).toBe(v);
    expect(splitDate(undefined)).toEqual({ d: '', m: '', y: '' });
  });

  it('an incomplete date is rejected by the kit with a message for its field', () => {
    expect(() => cleanDraft({ name: 'A', met: { date: INCOMPLETE } })).toThrowError('That date is not valid.');
    expect(() => cleanDraft({ name: 'A', birthday: INCOMPLETE })).toThrowError('That birthday is not valid.');
  });

  it('a draft made from a person saves back to the same person', () => {
    const p = person({
      nickname: 'Addie', company: 'Engines', met: { date: '2024-05', place: 'London' }, tags: ['maths'],
      contacts: [{ kind: 'phone', value: '+1 555 0100' }, { kind: 'email', value: 'a@example.invalid', label: 'work' }],
      birthday: '--12-10', notes: 'One\nTwo', links: [{ to: 'p2', kind: 'friend' }], cadenceDays: 90, favorite: true,
    });
    const { id, createdAt, updatedAt, ...fields } = p;
    void id; void createdAt; void updatedAt;
    expect(cleanDraft(toDraft(p), p.id)).toEqual(fields);
    const bare = person();
    const { id: i2, createdAt: c2, updatedAt: u2, ...bareFields } = bare;
    void i2; void c2; void u2;
    expect(cleanDraft(toDraft(bare), bare.id)).toEqual(bareFields);
  });

  it('small helpers', () => {
    expect(firstName('  Ada Lovelace ')).toBe('Ada');
    expect(toggle(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggle(['a'], 'b')).toEqual(['a', 'b']);
    expect(fileSafe('Ada / "Lovelace": née Byron?')).toBe('Ada Lovelace née Byron');
    expect(fileSafe('///')).toBe('contact');
    expect(looksLikeVCard('\uFEFF \r\nBEGIN:VCARD\r\n')).toBe(true);
    expect(looksLikeVCard('{"format":"connect-export"}')).toBe(false);
    expect(recoveryLines('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH-JJJJ-KKKK-MMMM-NNNN-PPPP')).toEqual([
      'AAAA-BBBB-CCCC-DDDD', 'EEEE-FFFF-GGGG-HHHH', 'JJJJ-KKKK-MMMM-NNNN', 'PPPP',
    ]);
    expect(sourceUrl('cslayergit.github.io', '/Connect/')).toBe('https://github.com/cslayergit/Connect');
    expect(sourceUrl('connect.example', '/')).toBeNull();
    expect(sourceUrl('user.github.io', '/')).toBeNull();
    const now = 1_000_000_000;
    expect(timeAgo(now - 5_000, now)).toBe('just now');
    expect(timeAgo(now - 60_000, now)).toBe('1 minute ago');
    expect(timeAgo(now - 3 * 3_600_000, now)).toBe('3 hours ago');
    expect(timeAgo(now - 2 * 86_400_000, now)).toBe('2 days ago');
  });
});

describe('strings', () => {
  it('follow the voice rules: no exclamation marks, no please, oops or sorry', () => {
    const all: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === 'string') all.push(v);
      else if (typeof v === 'function') all.push(String((v as (...a: unknown[]) => unknown)('x', 'y')));
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(S);
    walk(SYNC_MESSAGE);
    expect(all.length).toBeGreaterThan(200);
    for (const s of all) expect(s).not.toMatch(/!|\bplease\b|\boops\b|\bsorry\b/i);
  });

  it('pluralise counts', () => {
    expect(S.people.count(1)).toBe('1 person');
    expect(S.people.count(214)).toBe('214 people');
    expect(S.import.summary(3, 1)).toBe('3 contacts found. 1 is already in Connect.');
    expect(S.import.go(1)).toBe('Import 1 person');
  });

  it('every sync error that needs words has them', () => {
    for (const kind of ['auth', 'forbidden', 'repo-missing', 'remote-missing', 'remote-invalid', 'vault-mismatch', 'app-outdated', 'rate-limit', 'server', 'conflict', 'unexpected'] as const) {
      expect(SYNC_MESSAGE[kind].title.length).toBeGreaterThan(0);
      expect(SYNC_MESSAGE[kind].body('a/b').length).toBeGreaterThan(0);
    }
  });
});
