import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { FakeGitHub } from './fake-github';
import {
  env, probe, createVault, joinVault, unlock, unlockWithBiometrics, setPassphrase, newRecoveryKey,
  enableBiometrics, disableBiometrics, updateToken, setTokenExpiry, repoInfo, wipeDevice, loadDevice, release, type Connection,
} from '../src/lib/service';
import { idbGet, idbClear } from '../src/lib/idb';
import { randomBytes } from '../src/lib/bytes';
import { emptyData, type VaultData } from '../src/lib/model';
import {
  createPerson, updatePerson, patchPerson, deletePerson, createInteraction, updateInteraction, deleteInteraction,
  renameTag, undoChange, normalizeTag, cleanDraft, ValidationError, livePeople, liveInteractions, tagCounts,
  lastContactMap, interactionsFor, backlinks, dueList, upcomingBirthdays,
} from '../src/lib/people';
import {
  addDays, diffDays, isDateStr, isPartialDate, isBirthday, formatPartialDate, formatBirthday, formatDay,
  nextBirthday, relativeDay, dateOf, formatLongDay,
} from '../src/lib/dates';
import { fold, buildIndex, runQuery, sectionLetter, initials, tintIndex } from '../src/lib/search';
import { parseVCards, isDuplicate, toVCard } from '../src/lib/vcard';
import { exportPlain, exportEncrypted, importConnectFile, ImportError } from '../src/lib/transfer';
import type { LocalRecord } from '../src/lib/sync';

const CONN: Connection = { owner: 'me', repo: 'connect-data', token: 't0ken' };
const kindOf = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return (e as { kind?: string }).kind ?? String(e); } };

describe('service: setup, unlock, keys', () => {
  let fake: FakeGitHub;
  beforeEach(async () => {
    await idbClear();
    fake = new FakeGitHub();
    env.fetch = fake.fetch;
    env.argon2 = { m: 19456, t: 2, p: 1 };
  });

  it('probe validates the repository before anything is stored', async () => {
    expect((await probe(CONN)).remote).toBeNull();
    fake.isPrivate = false;
    expect(await kindOf(probe(CONN))).toBe('repo-public');
    fake.isPrivate = true;
    fake.canPush = false;
    expect(await kindOf(probe(CONN))).toBe('repo-readonly');
    fake.canPush = true;
    expect(await kindOf(probe({ ...CONN, token: 'bad' }))).toBe('auth');
    fake.repoExists = false;
    expect(await kindOf(probe(CONN))).toBe('not-found');
    expect(await loadDevice()).toBeNull();
  });

  it('create, lock, unlock; nothing readable is stored on the device or on GitHub', async () => {
    const { unlocked, recoveryKey, syncError } = await createVault(CONN, 'first passphrase');
    expect(syncError).toBeNull();
    expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
    const made = createPerson(unlocked.session.data, { name: 'Zadie Okafor', notes: 'secret note' }, unlocked.session.now());
    unlocked.session.apply(made.data);
    await unlocked.engine.flush();
    await unlocked.engine.sync();

    const stored = JSON.stringify([await idbGet('device'), await idbGet('local')]) + fake.file!.text;
    for (const leak of ['Zadie', 'secret note', 't0ken', 'connect-data', 'first passphrase', recoveryKey]) expect(stored).not.toContain(leak);

    expect(await kindOf(unlock({ passphrase: 'wrong' }))).toBe('wrong-secret');
    const again = await unlock({ passphrase: 'first passphrase' });
    expect(livePeople(again.session.data).map((p) => p.name)).toEqual(['Zadie Okafor']);
    expect(again.connection).toEqual(CONN);
    expect(again.engine.dirty).toBe(false);
    expect(await again.engine.sync()).toBe('clean');
    const viaRecovery = await unlock({ recoveryKey });
    expect(livePeople(viaRecovery.session.data)).toHaveLength(1);
    expect(await kindOf(createVault(CONN, 'x'))).toBe('vault-exists');
  });

  it('created offline-ish: a failed first push is kept and retried', async () => {
    const originalFetch = fake.fetch;
    let calls = 0;
    env.fetch = (u, i) => { calls++; if (calls === 2) fake.failNext = 'network'; return originalFetch(u, i); };
    const { unlocked, syncError } = await createVault(CONN, 'p');
    expect(syncError?.kind).toBe('offline');
    expect(fake.file).toBeNull();
    expect((await idbGet<LocalRecord>('local'))!.dirty).toBe(true);
    const u = await unlock({ passphrase: 'p' });
    expect(u.engine.dirty).toBe(true);
    expect(await u.engine.sync()).toBe('pushed');
    expect(unlocked.session.vaultId).toBe(u.session.vaultId);
  });

  it('unlock restores unsynced edits with the right revision', async () => {
    const { unlocked } = await createVault(CONN, 'p');
    unlocked.session.apply(createPerson(unlocked.session.data, { name: 'Offline Edit' }, unlocked.session.now()).data);
    await unlocked.engine.flush();
    const u = await unlock({ passphrase: 'p' });
    expect(u.engine.dirty).toBe(true);
    expect(u.session.baseRev).toBe(1);
    expect(await u.engine.sync()).toBe('pushed');
    expect(JSON.parse(fake.file!.text).rev).toBe(2);
  });

  it('second device joins with passphrase or recovery key', async () => {
    const { unlocked, recoveryKey } = await createVault(CONN, 'p');
    unlocked.session.apply(createPerson(unlocked.session.data, { name: 'Ada' }, unlocked.session.now()).data);
    await unlocked.engine.sync();
    await idbClear(); // "another device"
    const p = await probe(CONN);
    expect(p.remote).not.toBeNull();
    expect(await kindOf(joinVault(CONN, p.remote!, { passphrase: 'nope' }))).toBe('wrong-secret');
    expect(await loadDevice()).toBeNull();
    const b = await joinVault(CONN, p.remote!, { recoveryKey });
    expect(livePeople(b.session.data)).toHaveLength(1);
    expect(await b.engine.sync()).toBe('clean');
    expect((await unlock({ passphrase: 'p' })).session.vaultId).toBe(unlocked.session.vaultId);
  });

  it('change passphrase, reset with recovery key, new recovery key', async () => {
    const created = await createVault(CONN, 'old');
    const { recoveryKey } = created;
    let u = created.unlocked;
    expect(await kindOf(setPassphrase(u, { passphrase: 'wrong' }, 'new'))).toBe('wrong-secret');
    await setPassphrase(u, { passphrase: 'old' }, 'new');
    expect(u.engine.dirty).toBe(true);
    await u.engine.sync();
    expect(await kindOf(unlock({ passphrase: 'old' }))).toBe('wrong-secret');
    u = await unlock({ passphrase: 'new' });
    await setPassphrase(u, { recoveryKey }, 'newer'); // forgot-passphrase path
    u = await unlock({ passphrase: 'newer' });
    const key2 = await newRecoveryKey(u, { passphrase: 'newer' });
    expect(key2).not.toBe(recoveryKey);
    expect(await kindOf(unlock({ recoveryKey }))).toBe('wrong-secret');
    await unlock({ recoveryKey: key2 });
  });

  it('biometric slot: enable, unlock, wrong output, disable', async () => {
    const { unlocked: u } = await createVault(CONN, 'p');
    const prfOutput = randomBytes(32);
    const fakeCreate = async () => ({ credentialId: randomBytes(16), prfSalt: randomBytes(32), prfOutput: prfOutput.slice() });
    expect(await kindOf(unlockWithBiometrics(async () => prfOutput.slice()))).toBe('no-biometrics');
    expect(await kindOf(enableBiometrics(u, { passphrase: 'bad' }, fakeCreate))).toBe('wrong-secret');
    await enableBiometrics(u, { passphrase: 'p' }, fakeCreate);
    const dev = (await loadDevice())!;
    expect(dev.prf).not.toBeNull();
    const b = await unlockWithBiometrics(async (id, salt) => { expect(id).toHaveLength(16); expect(salt).toHaveLength(32); return prfOutput.slice(); });
    expect(b.session.vaultId).toBe(u.session.vaultId);
    expect(await kindOf(unlockWithBiometrics(async () => randomBytes(32)))).toBe('wrong-secret');
    await setPassphrase(b, { passphrase: 'p' }, 'p2'); // biometrics keep working after a passphrase change
    await unlockWithBiometrics(async () => prfOutput.slice());
    expect(await kindOf(unlock({ passphrase: 'p' }))).toBe('wrong-secret');
    await disableBiometrics();
    expect(await kindOf(unlockWithBiometrics(async () => prfOutput.slice()))).toBe('no-biometrics');
  });

  it('updateToken validates, re-encrypts and switches the live client', async () => {
    const { unlocked: u } = await createVault(CONN, 'p');
    fake.validToken = 'n3w';
    expect(await kindOf(u.engine.sync())).toBe('auth');
    expect(await kindOf(updateToken(u, 'still-wrong'))).toBe('auth');
    await updateToken(u, 'n3w', '2027-12-01');
    expect(await u.engine.sync()).toBe('clean');
    const again = await unlock({ passphrase: 'p' });
    expect(again.connection.token).toBe('n3w');
    expect((await loadDevice())!.tokenExpiresOn).toBe('2027-12-01');
    await setTokenExpiry(null);
    expect((await loadDevice())!.tokenExpiresOn).toBeNull();
    await setTokenExpiry('2028-01-31');
    expect((await loadDevice())!.tokenExpiresOn).toBe('2028-01-31');
    expect(await repoInfo(again)).toMatchObject({ fullName: 'me/connect-data', sizeKb: 12 });
  });

  it('wipeDevice removes everything local and leaves GitHub alone', async () => {
    await createVault(CONN, 'p');
    await wipeDevice();
    expect(await loadDevice()).toBeNull();
    expect(await kindOf(unlock({ passphrase: 'p' }))).toBe('no-device');
    expect(fake.file).not.toBeNull();
  });

  it('hand-over: a locked session finishes its push, then can no longer write the device copy', async () => {
    const { unlocked: a } = await createVault(CONN, 'p');
    a.session.apply(createPerson(a.session.data, { name: 'Before Lock' }, a.session.now()).data);
    // what store.lock() does: final flush, then a background push, handed to the service
    const flushed = a.engine.flush();
    release(a, flushed.then(() => a.engine.sync()));
    const b = await unlock({ passphrase: 'p' }); // waits for A's push
    expect(JSON.parse(fake.file!.text).rev).toBe(2);
    expect(b.engine.dirty).toBe(false);
    expect(livePeople(b.session.data).map((p) => p.name)).toEqual(['Before Lock']);
    b.session.apply(createPerson(b.session.data, { name: 'After Unlock' }, b.session.now()).data);
    await b.engine.flush();
    const saved = JSON.stringify(await idbGet('local'));
    a.session.apply(createPerson(a.session.data, { name: 'Ghost Write' }, a.session.now()).data);
    await a.engine.flush(); // retired: must not touch storage
    expect(await a.engine.sync()).toBe('clean'); // retired: must not push
    expect(JSON.stringify(await idbGet('local'))).toBe(saved);
    expect(await b.engine.sync()).toBe('pushed');
    await wipeDevice();
    await b.engine.flush(); // wiped: the live engine is retired too
    expect(await idbGet('local')).toBeUndefined();
  });

  it('export and import', async () => {
    const { unlocked: u } = await createVault(CONN, 'p');
    const s = u.session;
    s.apply(createPerson(s.data, { name: 'Ada' }, s.now()).data);
    const plain = exportPlain(s);
    const enc = await exportEncrypted(s);
    expect(plain).toContain('Ada');
    expect(enc).not.toContain('Ada');
    const id = livePeople(s.data)[0]!.id;
    s.apply(deletePerson(s.data, id, s.now()));
    expect((await importConnectFile(s, plain)).changed).toBe(0); // the deletion is newer than the export
    s.apply(createPerson(s.data, { name: 'Ada 2' }, s.now()).data);
    const before = s.editSeq;
    expect((await importConnectFile(s, enc)).changed).toBe(0);
    expect(s.editSeq).toBe(before);
    expect(await kindOf(importConnectFile(s, 'hello'))).toBe('not-connect');
    expect(await kindOf(importConnectFile(s, '{"format":"other"}'))).toBe('not-connect');
    expect(await kindOf(importConnectFile(s, enc.replace(s.vaultId, crypto.randomUUID())))).toBe('other-vault');
    await idbClear();
    fake.file = null;
    const other = (await createVault(CONN, 'q')).unlocked.session;
    expect((await importConnectFile(other, plain)).changed).toBe(1);
    expect(livePeople(other.data)[0]!.name).toBe('Ada');
    expect(other.editSeq).toBe(1);
    await expect(importConnectFile(other, enc)).rejects.toBeInstanceOf(ImportError);
  });
});

describe('people operations', () => {
  const T = Date.UTC(2026, 11, 30, 12);
  function seed(): { data: VaultData; a: string; b: string; c: string } {
    let data = emptyData();
    const mk = (name: string, extra = {}) => { const r = createPerson(data, { name, ...extra }, T); data = r.data; return r.id; };
    const a = mk('Ada Lovelace', { tags: ['Maths', '#london ', 'maths'], company: ' Analytical  Engines ', cadenceDays: 30 });
    const b = mk('Bob Stone', { birthday: '--01-05' });
    const c = mk('Cy Young', { links: [{ to: a, kind: 'introduced-by' }, { to: a, kind: 'introduced-by' }, { to: 'self', kind: 'friend' }] });
    return { data, a, b, c };
  }

  it('cleanDraft trims, normalises and validates', () => {
    const { data, a, c } = seed();
    expect(data.people[a]).toMatchObject({ tags: ['maths', 'london'], company: 'Analytical Engines' });
    expect(data.people[a]!.nickname).toBeUndefined();
    expect(data.people[c]!.links).toHaveLength(2);
    expect(() => cleanDraft({ name: '   ' })).toThrow(ValidationError);
    expect(() => cleanDraft({ name: 'x', birthday: '1990-02-30' })).toThrow(ValidationError);
    expect(() => cleanDraft({ name: 'x', met: { date: '2026-13' } })).toThrow(ValidationError);
    expect(cleanDraft({ name: 'x', met: { date: '2026', place: ' ' } }).met).toEqual({ date: '2026' });
    expect(cleanDraft({ name: 'x', contacts: [{ kind: 'email', value: ' ' }, { kind: 'bogus' as never, value: 'v' }] }).contacts).toEqual([{ kind: 'other', value: 'v' }]);
    expect(normalizeTag('  #Book   Club, ')).toBe('book club');
    expect(cleanDraft({ name: 'x', links: [{ to: 'me', kind: 'friend' }] }, 'me').links).toEqual([]);
  });

  it('updatePerson replaces editable fields and keeps unknown ones', () => {
    const { data, a } = seed();
    const withFuture = { ...data, people: { ...data.people, [a]: { ...data.people[a]!, futureField: { x: 1 } } } } as VaultData;
    const next = updatePerson(withFuture, a, { name: 'Ada King' }, T + 5);
    expect(next.people[a]).toMatchObject({ name: 'Ada King', tags: [], updatedAt: T + 5, createdAt: T, futureField: { x: 1 } });
    expect(next.people[a]!.company).toBeUndefined();
    expect(next.people[a]!.cadenceDays).toBeUndefined();
    expect(data.people[a]!.name).toBe('Ada Lovelace'); // input untouched
    expect(() => updatePerson(data, 'missing', { name: 'x' }, T)).toThrow(ValidationError);
  });

  it('patchPerson toggles small fields', () => {
    const { data, a } = seed();
    const fav = patchPerson(data, a, { favorite: true }, T + 1);
    expect(fav.people[a]!.favorite).toBe(true);
    const unfav = patchPerson(fav, a, { favorite: false }, T + 2);
    expect('favorite' in unfav.people[a]!).toBe(false);
    expect('cadenceDays' in patchPerson(data, a, { cadenceDays: undefined }, T + 3).people[a]!).toBe(false);
  });

  it('deletePerson cascades to links and history; undoChange puts it back', () => {
    const { data, a, b, c } = seed();
    let d = createInteraction(data, { date: '2026-12-01', kind: 'met', people: [a] }, T + 1).data;
    d = createInteraction(d, { date: '2026-12-02', kind: 'event', people: [a, b, a] }, T + 2).data;
    expect(liveInteractions(d).find((i) => i.kind === 'event')!.people).toEqual([a, b]);
    const gone = deletePerson(d, a, T + 10);
    expect(livePeople(gone).map((p) => p.name).sort()).toEqual(['Bob Stone', 'Cy Young']);
    expect(gone.people[a]).toMatchObject({ deletedAt: T + 10, name: '' });
    expect(gone.people[c]!.links.map((l) => l.to)).toEqual(['self']);
    expect(gone.people[c]!.updatedAt).toBe(T + 10);
    expect(liveInteractions(gone)).toHaveLength(1);
    expect(liveInteractions(gone)[0]!.people).toEqual([b]);
    const laterElsewhere = createPerson(gone, { name: 'Merged In Later' }, T + 15).data; // arrives between delete and undo
    const back = undoChange(laterElsewhere, d, gone, T + 20);
    expect(livePeople(back).map((p) => p.name)).toContain('Merged In Later');
    expect(back.people[a]).toMatchObject({ name: 'Ada Lovelace', updatedAt: T + 20 });
    expect(back.people[a]!.deletedAt).toBeUndefined();
    expect(back.people[c]!.links).toHaveLength(2);
    expect(liveInteractions(back)).toHaveLength(2);
    expect(back.people[b]!.updatedAt).toBe(T); // untouched records keep their timestamp
    const added = createPerson(d, { name: 'New' }, T + 30);
    expect(livePeople(undoChange(added.data, d, added.data, T + 40))).toHaveLength(3); // undo of an add = tombstone
  });

  it('interactions: validation, update, delete, per-person order', () => {
    const { data, a, b } = seed();
    expect(() => createInteraction(data, { date: 'nope', kind: 'met', people: [a] }, T)).toThrow(ValidationError);
    expect(() => createInteraction(data, { date: '2026-12-01', kind: 'met', people: ['ghost'] }, T)).toThrow(ValidationError);
    let r = createInteraction(data, { date: '2026-12-01', kind: 'call', people: [a], note: ' hi \n\n\n\nthere ' }, T + 1);
    expect(r.data.interactions[r.id]!.note).toBe('hi\n\nthere');
    const first = r.id;
    r = createInteraction(r.data, { date: '2026-12-01', kind: 'met', people: [a, b] }, T + 2);
    r = createInteraction(r.data, { date: '2026-11-01', kind: 'email', people: [a] }, T + 3);
    expect(interactionsFor(r.data, a).map((i) => i.kind)).toEqual(['met', 'call', 'email']);
    const upd = updateInteraction(r.data, first, { date: '2026-12-05', kind: 'call', people: [a] }, T + 4);
    expect(upd.interactions[first]!.note).toBeUndefined();
    expect(lastContactMap(upd, '2026-12-30').get(a)).toBe('2026-12-05');
    expect(lastContactMap(upd, '2026-12-03').get(a)).toBe('2026-12-01'); // future entries do not count
    expect(liveInteractions(deleteInteraction(upd, first, T + 5))).toHaveLength(2);
  });

  it('tags: counts, rename, merge, delete', () => {
    let { data, b, c } = seed();
    data = updatePerson(data, b, { name: 'Bob Stone', tags: ['london', 'climbing'] }, T + 1);
    data = updatePerson(data, c, { name: 'Cy Young', tags: ['climbing'] }, T + 1);
    expect(tagCounts(data)).toEqual([['climbing', 2], ['london', 2], ['maths', 1]]);
    const merged = renameTag(data, 'climbing', 'London', T + 2);
    expect(tagCounts(merged)).toEqual([['london', 3], ['maths', 1]]);
    expect(merged.people[b]!.tags).toEqual(['london']);
    expect(tagCounts(renameTag(data, 'maths', '', T + 3)).map((t) => t[0])).toEqual(['climbing', 'london']);
    expect(renameTag(data, 'absent', 'x', T)).toBe(data);
  });

  it('due list, snooze, birthdays, backlinks', () => {
    const { data, a, b, c } = seed();
    const made = dateOf(T);
    expect(dueList(data, addDays(made, 29))).toEqual([]);
    const due = dueList(data, addDays(made, 33));
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ lastContact: null, dueOn: addDays(made, 30), overdueDays: 3 });
    const snoozed = patchPerson(data, a, { snoozeUntil: addDays(made, 40) }, T + 1);
    expect(dueList(snoozed, addDays(made, 33))).toEqual([]);
    expect(dueList(snoozed, addDays(made, 40))).toHaveLength(1);
    const met = createInteraction(data, { date: addDays(made, 20), kind: 'met', people: [a] }, T + 2).data;
    expect(dueList(met, addDays(made, 33))).toEqual([]);
    expect(dueList(met, addDays(made, 50))[0]).toMatchObject({ lastContact: addDays(made, 20), overdueDays: 0 });
    const bd = upcomingBirthdays(data, '2026-12-30');
    expect(bd).toHaveLength(1);
    expect(bd[0]).toMatchObject({ date: '2027-01-05', inDays: 6, turns: null });
    expect(bd[0]!.person.id).toBe(b);
    expect(backlinks(data, a).map((x) => [x.from.id, x.link.kind])).toEqual([[c, 'introduced-by']]);
  });
});

describe('dates', () => {
  it('validation', () => {
    expect(isDateStr('2024-02-29')).toBe(true);
    expect(isDateStr('2023-02-29')).toBe(false);
    expect(isDateStr('2023-2-9')).toBe(false);
    expect(['2019', '2019-05', '2019-05-03'].every(isPartialDate)).toBe(true);
    expect(['19', '2019-00', '2019-05-32', '1800'].some(isPartialDate)).toBe(false);
    expect(isBirthday('--02-29')).toBe(true);
    expect(isBirthday('--02-30')).toBe(false);
    expect(isBirthday('1990-05-03')).toBe(true);
  });
  it('arithmetic crosses DST and year boundaries', () => {
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(diffDays('2026-10-24', '2026-10-26')).toBe(2);
    expect(diffDays('2026-12-30', '2026-01-01')).toBe(-363);
  });
  it('formatting', () => {
    expect(formatPartialDate('2019')).toBe('2019');
    expect(formatPartialDate('2019-05')).toBe('May 2019');
    expect(formatPartialDate('2019-05-03')).toBe('3 May 2019');
    expect(formatBirthday('--05-03')).toBe('3 May');
    expect(formatBirthday('1990-12-25')).toBe('25 December 1990');
    expect(formatDay('2026-12-30', '2026-12-30')).toBe('Wed 30 Dec');
    expect(formatDay('2025-01-01', '2026-12-30')).toBe('Wed 1 Jan 2025');
    expect(formatLongDay('2026-12-30')).toBe('Wednesday 30 December');
  });
  it('next birthday, including 29 February', () => {
    expect(nextBirthday('1990-12-30', '2026-12-30')).toEqual({ date: '2026-12-30', turns: 36 });
    expect(nextBirthday('1990-12-29', '2026-12-30')).toEqual({ date: '2027-12-29', turns: 37 });
    expect(nextBirthday('--02-29', '2026-12-30')).toEqual({ date: '2027-02-28', turns: null });
    expect(nextBirthday('2000-02-29', '2027-03-01')).toEqual({ date: '2028-02-29', turns: 28 });
  });
  it('relative days', () => {
    const f = '2026-12-30';
    expect([0, -1, 1, -3, 5, -13, -14, -45, -75, -400, -800].map((n) => relativeDay(addDays(f, n), f))).toEqual([
      'today', 'yesterday', 'tomorrow', '3 days ago', 'in 5 days', '13 days ago', '2 weeks ago', '6 weeks ago', '2 months ago', '13 months ago', '2 years ago',
    ]);
  });
});

describe('search', () => {
  const T = 1_800_000_000_000;
  let data = emptyData();
  const mk = (d: Parameters<typeof createPerson>[1], ts = T) => { const r = createPerson(data, d, ts); data = r.data; return r.id; };
  const zoe = mk({ name: 'Zoë Müller', company: 'Straße GmbH', tags: ['berlin'], contacts: [{ kind: 'phone', value: '+49 (170) 123-4567' }] }, T + 1);
  const anna = mk({ name: 'Anna Berg', role: 'Mueller specialist', favorite: true, tags: ['berlin', 'climbing'] }, T + 2);
  const marc = mk({ name: 'Marc-André Łukasz', notes: 'Met at the Berlin conference', met: { place: 'Kraków' } }, T + 3);
  const index = buildIndex(livePeople(data));
  const q = (text: string, extra = {}) => runQuery(index, { text, tags: [], favorites: false, sort: 'name', ...extra }, new Map([[anna, '2026-01-01'], [marc, '2026-06-01']])).map((p) => p.id);

  it('folds accents, case and ligatures', () => {
    expect(fold('  Zoë   MÜLLER ')).toBe('zoe muller');
    expect(fold('Straße')).toBe('strasse');
    expect(fold('Łukasz Ærø')).toBe('lukasz aero');
  });
  it('matches every term, ranks name hits first', () => {
    expect(q('zoe')).toEqual([zoe]);
    expect(q('MULLER')).toEqual([zoe]);
    expect(q('mu')).toEqual([zoe, anna]); // name-word prefix beats role prefix
    expect(q('berlin')).toEqual([anna, marc, zoe]); // all weak hits: alphabetical
    expect(q('berlin anna')).toEqual([anna]);
    expect(q('krakow')).toEqual([marc]);
    expect(q('strasse')).toEqual([zoe]);
    expect(q('lukasz')).toEqual([marc]);
    expect(q('andre')).toEqual([marc]);
    expect(q('xyz')).toEqual([]);
  });
  it('tag terms, phone digits, filters, sort orders', () => {
    expect(q('#climb')).toEqual([anna]);
    expect(q('#berlin')).toEqual([anna, zoe]);
    expect(q('170123')).toEqual([zoe]);
    expect(q('0170 123')).toEqual([]); // digits must be contiguous in the stored number
    expect(q('', { tags: ['berlin'] })).toEqual([anna, zoe]);
    expect(q('', { tags: ['berlin', 'climbing'] })).toEqual([anna]);
    expect(q('', { favorites: true })).toEqual([anna]);
    expect(q('')).toEqual([anna, marc, zoe]);
    expect(q('', { sort: 'added' })).toEqual([marc, anna, zoe]);
    expect(q('', { sort: 'contacted' })).toEqual([marc, anna, zoe]);
  });
  it('section letters, initials, tint', () => {
    expect(['Zoë', 'élan', '42 Ltd', '张伟', ''].map(sectionLetter)).toEqual(['Z', 'E', '#', '#', '#']);
    expect(['Ada Lovelace', 'ada', 'Jean-Luc van der Berg', '  ', '张伟'].map(initials)).toEqual(['AL', 'A', 'JB', '?', '张']);
    expect(tintIndex(zoe)).toBe(tintIndex(zoe));
    expect(tintIndex(zoe)).toBeGreaterThanOrEqual(0);
    expect(tintIndex(zoe)).toBeLessThan(8);
  });
});

describe('vcard', () => {
  it('parses a typical iOS export (3.0, folded lines, groups, escapes)', () => {
    const text = [
      'BEGIN:VCARD', 'VERSION:3.0', 'N:Lovelace;Ada;;;', 'FN:Ada Lovelace', 'NICKNAME:Countess', 'ORG:Analytical Engines;Research', 'TITLE:Mathematician',
      'EMAIL;type=INTERNET;type=HOME;type=pref:ada@example.org', 'TEL;type=CELL;type=VOICE;type=pref:+44 20 7946 0000', 'TEL;type=CELL:+44 20 7946 0000',
      'item1.ADR;type=WORK:;;12 St James\\, Sq;London;;SW1;UK', 'item2.URL;type=pref:https://www.linkedin.com/in/ada', 'URL:https://ada.example.org',
      'BDAY:1985-12-10', 'NOTE:First line\\nSecond\\; line that is long enough to be folded by the exporter so we', '  test unfolding', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'N:;;;;', 'FN:', 'ORG:Acme Ltd;', 'TEL;type=MAIN:555', 'BDAY;value=date:1604-03-09', 'END:VCARD',
      'BEGIN:VCARD', 'VERSION:3.0', 'N:;;;;', 'END:VCARD',
    ].join('\r\n');
    const [ada, acme, ...rest] = parseVCards(text);
    expect(rest).toEqual([]);
    expect(ada).toMatchObject({ name: 'Ada Lovelace', nickname: 'Countess', company: 'Analytical Engines', role: 'Mathematician', birthday: '1985-12-10' });
    expect(ada!.notes).toBe('First line\nSecond; line that is long enough to be folded by the exporter so we test unfolding');
    expect(ada!.contacts).toEqual([
      { kind: 'email', value: 'ada@example.org', label: 'home' },
      { kind: 'phone', value: '+44 20 7946 0000', label: 'mobile' },
      { kind: 'address', value: '12 St James, Sq, London, SW1, UK', label: 'work' },
      { kind: 'linkedin', value: 'https://www.linkedin.com/in/ada' },
      { kind: 'website', value: 'https://ada.example.org' },
    ]);
    expect(acme).toMatchObject({ name: 'Acme Ltd', birthday: '--03-09' });
    expect(acme!.company).toBeUndefined();
    expect(cleanDraft(ada!).name).toBe('Ada Lovelace'); // drafts pass validation as-is
  });
  it('parses vCard 2.1 quoted-printable with soft line breaks, and 4.0 values', () => {
    const v21 = 'BEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;Zo=C3=AB\r\nTEL;CELL:0170 1234567\r\nNOTE;ENCODING=QUOTED-PRINTABLE:Line one=0D=0ALine=\r\n two\r\nEND:VCARD\r\n';
    const [z] = parseVCards(v21);
    expect(z).toMatchObject({ name: 'Zoë Müller', notes: 'Line one\r\nLine two' });
    expect(cleanDraft(z!).notes).toBe('Line one\nLine two');
    expect(z!.contacts).toEqual([{ kind: 'phone', value: '0170 1234567', label: 'mobile' }]);
    const v40 = 'BEGIN:VCARD\nVERSION:4.0\nFN:Bo\nTEL;VALUE=uri;TYPE="voice,cell":tel:+1-555-0100\nEMAIL:mailto:bo@example.com\nBDAY:--0412\nEND:VCARD';
    expect(parseVCards(v40)[0]).toMatchObject({ name: 'Bo', birthday: '--04-12', contacts: [{ kind: 'phone', value: '+1-555-0100', label: 'mobile' }, { kind: 'email', value: 'bo@example.com' }] });
    expect(parseVCards('garbage\n:\nBEGIN:VCARD\nFN:Only Name')).toEqual([]);
  });
  it('duplicate detection and export round-trip', () => {
    let data = emptyData();
    data = createPerson(data, { name: 'Ada Lovelace', contacts: [{ kind: 'phone', value: '+44 (20) 7946-0000' }] }, 1).data;
    data = createPerson(data, { name: 'No Contacts' }, 1).data;
    const people = livePeople(data);
    expect(isDuplicate({ name: 'ada  LOVELACE', contacts: [{ kind: 'phone', value: '020 7946 0000' }] }, people)).toBe(true);
    expect(isDuplicate({ name: 'Ada Lovelace', contacts: [{ kind: 'phone', value: '+1 555 000 1111' }] }, people)).toBe(false);
    expect(isDuplicate({ name: 'Ada Lovelace' }, people)).toBe(true);
    expect(isDuplicate({ name: 'No Contacts', contacts: [{ kind: 'email', value: 'x@y.z' }] }, people)).toBe(true);
    expect(isDuplicate({ name: 'Someone Else' }, people)).toBe(false);
    const p = createPerson(emptyData(), { name: 'Jean-Luc Picard; Jr', company: 'Starfleet, HQ', birthday: '--07-13', contacts: [{ kind: 'email', value: 'jl@example.org' }, { kind: 'website', value: 'https://picard.example' }, { kind: 'other', value: 'not exported' }] }, 1);
    const card = toVCard(livePeople(p.data)[0]!);
    expect(card).toContain('FN:Jean-Luc Picard\\; Jr\r\n');
    expect(card).not.toContain('not exported');
    expect(parseVCards(card)[0]).toMatchObject({ name: 'Jean-Luc Picard; Jr', company: 'Starfleet, HQ', birthday: '--07-13', contacts: [{ kind: 'email', value: 'jl@example.org' }, { kind: 'website', value: 'https://picard.example' }] });
  });
});
