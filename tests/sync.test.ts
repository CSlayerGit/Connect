import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { FakeGitHub } from './fake-github';
import { createGitHub, GitHubError, parseRepoRef } from '../src/lib/github';
import { importAesKey } from '../src/lib/crypto';
import { createVaultKeys, makePassphraseSlot, unwrapWithPassphrase, openVault, parseVaultFile } from '../src/lib/vault';
import { emptyData, personTombstone, type Person } from '../src/lib/model';
import { Session } from '../src/lib/session';
import { SyncEngine, SyncError, type LocalRecord } from '../src/lib/sync';
import { canonical } from '../src/lib/merge';
import { idbGet, idbSet, idbDel, idbClear } from '../src/lib/idb';

const FAST = { m: 19456, t: 2, p: 1 };
const PASS = 'test passphrase';

interface Device { session: Session; engine: SyncEngine; saved: () => LocalRecord | null; saves: () => number }

function wire(fake: FakeGitHub, session: Session, record: Pick<LocalRecord, 'dirty' | 'remoteSha' | 'etag' | 'lastSyncAt'>): Device {
  let saved: LocalRecord | null = null;
  let saves = 0;
  const gh = createGitHub({ owner: 'me', repo: 'connect-data', token: 't0ken', fetch: fake.fetch });
  const engine = new SyncEngine({ gh, session, record, save: async (r) => { saved = r; saves++; } });
  return { session, engine, saved: () => saved, saves: () => saves };
}

/** First device: creates the vault. */
async function createDevice(fake: FakeGitHub): Promise<Device> {
  const k = await createVaultKeys(PASS, FAST);
  const session = new Session(k.vaultId, await importAesKey(k.dekRaw), k.slots, 0, emptyData());
  return wire(fake, session, { dirty: true, remoteSha: null, etag: null, lastSyncAt: null });
}

/** Another device: downloads the vault and unlocks it with the passphrase. */
async function joinDevice(fake: FakeGitHub, passphrase = PASS): Promise<Device> {
  const gh = createGitHub({ owner: 'me', repo: 'connect-data', token: 't0ken', fetch: fake.fetch });
  const res = await gh.getFile();
  if (res.status !== 'ok') throw new Error('no vault');
  const file = parseVaultFile(res.text);
  const dek = await importAesKey(await unwrapWithPassphrase(file.vaultId, file.slots.passphrase, passphrase));
  const session = new Session(file.vaultId, dek, file.slots, file.rev, await openVault(file, dek));
  return wire(fake, session, { dirty: false, remoteSha: res.sha, etag: res.etag, lastSyncAt: Date.now() });
}

function add(d: Device, name: string): string {
  const ts = d.session.now();
  const id = crypto.randomUUID();
  const p: Person = { id, createdAt: ts, updatedAt: ts, name, tags: [], contacts: [], links: [] };
  d.session.apply({ ...d.session.data, people: { ...d.session.data.people, [id]: p } });
  return id;
}
function rename(d: Device, id: string, name: string): void {
  const p = d.session.data.people[id]!;
  d.session.apply({ ...d.session.data, people: { ...d.session.data.people, [id]: { ...p, name, updatedAt: d.session.now() } } });
}
function remove(d: Device, id: string): void {
  const p = d.session.data.people[id]!;
  d.session.apply({ ...d.session.data, people: { ...d.session.data.people, [id]: personTombstone(p, d.session.now()) } });
}
const names = (d: Device) => Object.values(d.session.data.people).filter((p) => !p.deletedAt).map((p) => p.name).sort();
const remoteRev = (fake: FakeGitHub) => parseVaultFile(fake.file!.text).rev;

describe('sync engine', () => {
  it('first sync creates vault.json; a clean sync afterwards makes no write', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    expect(await a.engine.sync()).toBe('pushed');
    expect(fake.file).not.toBeNull();
    expect(remoteRev(fake)).toBe(1);
    expect(a.engine.dirty).toBe(false);
    expect(a.saved()).toMatchObject({ dirty: false, remoteSha: fake.file!.sha });
    expect(a.saved()!.file.rev).toBe(1);
    expect(fake.file!.text).not.toContain('Ada'); // nothing readable reaches GitHub
    const puts = fake.count('PUT');
    expect(await a.engine.sync()).toBe('clean');
    expect(fake.count('PUT')).toBe(puts);
  });

  it('a second device pulls, and both converge after edits on each side', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    const ada = add(a, 'Ada');
    await a.engine.sync();
    const b = await joinDevice(fake);
    expect(names(b)).toEqual(['Ada']);

    add(b, 'Bob'); // B edits offline
    rename(a, ada, 'Ada L.'); // A edits offline
    add(a, 'Cy');
    expect(await b.engine.sync()).toBe('pushed'); // B gets there first
    expect(await a.engine.sync()).toBe('merged'); // A must merge, then push
    expect(await b.engine.sync()).toBe('pulled');
    expect(names(a)).toEqual(['Ada L.', 'Bob', 'Cy']);
    expect(canonical(a.session.data)).toBe(canonical(b.session.data));
    expect(remoteRev(fake)).toBe(3);
    expect(a.session.baseRev).toBe(3);
    expect(b.session.baseRev).toBe(3);
  });

  it('uses the ETag: an unchanged remote answers 304 and nothing is downloaded', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync(); // push: etag unknown afterwards
    await a.engine.sync(); // full GET, same sha -> learns etag
    expect(a.saved()!.etag).toBe(`W/"${fake.file!.sha}"`);
    const before = fake.log.length;
    expect(await a.engine.sync()).toBe('clean');
    expect(fake.log.slice(before)).toEqual(['GET /repos/me/connect-data/contents/vault.json']);
  });

  it('losing the race (409) refetches, merges and retries', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync();
    const b = await joinDevice(fake);
    add(a, 'From A');
    add(b, 'From B');
    fake.beforeNextPut = async () => { await b.engine.sync(); }; // B lands between A's GET and A's PUT
    expect(await a.engine.sync()).toBe('merged');
    await b.engine.sync();
    expect(names(a)).toEqual(['Ada', 'From A', 'From B']);
    expect(names(b)).toEqual(['Ada', 'From A', 'From B']);
  });

  it('an edit made while a push is in flight is pushed by the same sync call', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'One');
    fake.beforeNextPut = () => { add(a, 'Two'); };
    await a.engine.sync();
    expect(a.engine.dirty).toBe(false);
    const b = await joinDevice(fake);
    expect(names(b)).toEqual(['One', 'Two']);
    expect(a.saved()).toMatchObject({ dirty: false });
  });

  it('deletions propagate and are not resurrected by a stale device', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    const id = add(a, 'Gone');
    add(a, 'Stays');
    await a.engine.sync();
    const b = await joinDevice(fake);
    remove(a, id);
    await a.engine.sync();
    add(b, 'New on B'); // B still holds the live record
    await b.engine.sync();
    await a.engine.sync();
    expect(names(a)).toEqual(['New on B', 'Stays']);
    expect(names(b)).toEqual(['New on B', 'Stays']);
  });

  it('a passphrase change on one device reaches the other', async () => {
    const fake = new FakeGitHub();
    const k = await createVaultKeys(PASS, FAST);
    const a = wire(fake, new Session(k.vaultId, await importAesKey(k.dekRaw), k.slots, 0, emptyData()),
      { dirty: true, remoteSha: null, etag: null, lastSyncAt: null });
    add(a, 'Ada');
    await a.engine.sync();
    const b = await joinDevice(fake);
    const slot = await makePassphraseSlot(k.vaultId, k.dekRaw, 'brand new passphrase', FAST);
    a.session.setSlots({ ...a.session.slots, passphrase: slot, updatedAt: a.session.now() });
    expect(await a.engine.sync()).toBe('pushed');
    expect(await b.engine.sync()).toBe('pulled');
    expect(b.session.slots.passphrase.salt).toBe(slot.salt);
    expect(b.saved()!.file.slots.passphrase.salt).toBe(slot.salt); // next unlock on B needs the new passphrase
    const c = await joinDevice(fake, 'brand new passphrase');
    expect(names(c)).toEqual(['Ada']);
    await expect(joinDevice(fake, PASS)).rejects.toThrow();
  });

  it('flush() persists every edit with dirty=true and a decryptable file', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync();
    add(a, 'Bea');
    await a.engine.flush();
    const rec = a.saved()!;
    expect(rec.dirty).toBe(true);
    expect(rec.file.rev).toBe(2);
    expect(Object.keys((await openVault(rec.file, a.session.dek)).people)).toHaveLength(2);
    // restart from the saved record: still dirty, and the next sync pushes exactly once
    const again = wire(fake, new Session(a.session.vaultId, a.session.dek, rec.file.slots, 1, await openVault(rec.file, a.session.dek)), rec);
    expect(again.engine.dirty).toBe(true);
    const puts = fake.count('PUT');
    expect(await again.engine.sync()).toBe('pushed');
    expect(fake.count('PUT')).toBe(puts + 1);
  });

  it('crash after a successful PUT but before the save: next start does not push again', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.flush();
    const stale = a.saved()!; // dirty, remoteSha null
    await a.engine.sync(); // PUT succeeded; pretend the following save was lost
    const restarted = wire(fake, new Session(a.session.vaultId, a.session.dek, stale.file.slots, 0, await openVault(stale.file, a.session.dek)), stale);
    const puts = fake.count('PUT');
    expect(await restarted.engine.sync()).toBe('clean');
    expect(fake.count('PUT')).toBe(puts);
    expect(restarted.saved()).toMatchObject({ dirty: false, remoteSha: fake.file!.sha });
  });

  it('files over 1 MB are fetched through the blob endpoint', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync();
    fake.bigFileMode = true;
    const b = await joinDevice(fake);
    expect(names(b)).toEqual(['Ada']);
    expect(fake.count('GET /repos/me/connect-data/git/blobs/')).toBe(1);
  });

  it('maps failures to SyncError kinds and never overwrites a remote it cannot read', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync();
    const kind = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return (e as SyncError).kind; } };

    fake.failNext = 'network';
    expect(await kind(a.engine.sync())).toBe('offline');
    fake.failNext = { status: 401 };
    expect(await kind(a.engine.sync())).toBe('auth');
    fake.failNext = { status: 403, message: 'Resource not accessible by personal access token' };
    expect(await kind(a.engine.sync())).toBe('forbidden');
    fake.failNext = { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 120) } };
    try { await a.engine.sync(); throw new Error('should fail'); } catch (e) {
      expect((e as SyncError).kind).toBe('rate-limit');
      expect((e as SyncError).retryAfterSec).toBeGreaterThan(100);
    }
    fake.failNext = { status: 429, headers: { 'retry-after': '7' } };
    try { await a.engine.sync(); throw new Error('should fail'); } catch (e) { expect((e as SyncError).retryAfterSec).toBe(7); }
    fake.failNext = { status: 503 };
    expect(await kind(a.engine.sync())).toBe('server');

    const good = fake.file!.text;
    const puts = fake.count('PUT');
    add(a, 'Unpushed');

    fake.writeDirect('garbage');
    expect(await kind(a.engine.sync())).toBe('remote-invalid');
    fake.writeDirect(JSON.stringify({ ...JSON.parse(good), version: 99 }));
    expect(await kind(a.engine.sync())).toBe('app-outdated');
    fake.writeDirect(JSON.stringify({ ...JSON.parse(good), vaultId: crypto.randomUUID() }));
    expect(await kind(a.engine.sync())).toBe('vault-mismatch');
    const other = await createVaultKeys('x', FAST); // same vaultId but encrypted under a different key
    fake.writeDirect(JSON.stringify({ ...JSON.parse(good), slots: other.slots, payload: { ...JSON.parse(good).payload, ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' } }));
    expect(await kind(a.engine.sync())).toBe('remote-invalid');
    fake.file = null;
    expect(await kind(a.engine.sync())).toBe('remote-missing');
    fake.repoExists = false;
    expect(await kind(a.engine.sync())).toBe('repo-missing');
    fake.repoExists = true;
    expect(fake.count('PUT')).toBe(puts); // none of the above wrote anything
    expect(a.engine.dirty).toBe(true);

    // the owner explicitly chooses to restore GitHub from this device
    expect(await a.engine.sync({ overwriteRemote: true })).toBe('pushed');
    const b = await joinDevice(fake);
    expect(names(b)).toEqual(['Ada', 'Unpushed']);
  });

  it('overwriteRemote replaces an unreadable remote and keeps the revision counter moving', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync();
    fake.writeDirect('garbage');
    await expect(a.engine.sync()).rejects.toBeInstanceOf(SyncError);
    await a.engine.sync({ overwriteRemote: true });
    expect(remoteRev(fake)).toBe(2);
    expect(await a.engine.sync()).toBe('clean');
  });

  it('gives up with conflict after repeated races', async () => {
    const fake = new FakeGitHub();
    const a = await createDevice(fake);
    add(a, 'Ada');
    await a.engine.sync();
    const b = await joinDevice(fake);
    add(a, 'x');
    let n = 0;
    const race = async () => { add(b, 'b' + n++); await b.engine.sync(); fake.beforeNextPut = race; };
    fake.beforeNextPut = race;
    await expect(a.engine.sync()).rejects.toMatchObject({ kind: 'conflict' });
    fake.beforeNextPut = null;
    expect(await a.engine.sync()).toBe('merged');
  });
});

describe('github client', () => {
  it('getRepo reports privacy and push permission', async () => {
    const fake = new FakeGitHub();
    const gh = createGitHub({ owner: 'me', repo: 'connect-data', token: 't0ken', fetch: fake.fetch });
    expect(await gh.getRepo()).toMatchObject({ isPrivate: true, canPush: true, fullName: 'me/connect-data' });
    const bad = createGitHub({ owner: 'me', repo: 'connect-data', token: 'wrong', fetch: fake.fetch });
    await expect(bad.getRepo()).rejects.toMatchObject({ kind: 'auth' } satisfies Partial<GitHubError>);
  });
  it('sends only CORS-allowed headers and never caches', async () => {
    const seen: RequestInit[] = [];
    const fake = new FakeGitHub();
    const spy: typeof fetch = (u, i) => { seen.push(i!); return fake.fetch(u, i); };
    const gh = createGitHub({ owner: 'me', repo: 'connect-data', token: 't0ken', fetch: spy });
    await gh.putFile('{}', null, 'm');
    await gh.getFile('W/"x"');
    const allowed = ['authorization', 'accept', 'content-type', 'if-none-match'];
    for (const init of seen) {
      for (const name of Object.keys(init.headers as Record<string, string>)) expect(allowed).toContain(name.toLowerCase());
      expect(init.cache).toBe('no-store');
      expect(init.credentials).toBe('omit');
    }
  });
  it('parseRepoRef accepts the common spellings', () => {
    expect(parseRepoRef('me/connect-data')).toEqual({ owner: 'me', repo: 'connect-data' });
    expect(parseRepoRef(' https://github.com/Me/connect-data.git ')).toEqual({ owner: 'Me', repo: 'connect-data' });
    expect(parseRepoRef('git@github.com:me/connect-data.git')).toEqual({ owner: 'me', repo: 'connect-data' });
    expect(parseRepoRef('https://github.com/me/connect-data/')).toEqual({ owner: 'me', repo: 'connect-data' });
    expect(parseRepoRef('connect-data')).toBeNull();
    expect(parseRepoRef('a/b/c')).toBeNull();
  });
});

describe('idb', () => {
  it('stores and returns structured values', async () => {
    await idbSet('k', { a: 1, b: new Uint8Array([1, 2, 3]) });
    const v = await idbGet<{ a: number; b: Uint8Array }>('k');
    expect(v!.a).toBe(1);
    expect(Array.from(v!.b)).toEqual([1, 2, 3]);
    await idbDel('k');
    expect(await idbGet('k')).toBeUndefined();
    await idbSet('x', 1);
    await idbClear();
    expect(await idbGet('x')).toBeUndefined();
  });
});
