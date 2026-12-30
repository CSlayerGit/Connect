import { describe, it, expect } from 'vitest';
import { b64, unb64, base32, unbase32, hex, unhex, utf8, fromUtf8, gzip, gunzip, randomBytes } from '../src/lib/bytes';
import { argon2Raw, importAesKey, hkdfAesKey, seal, open, DecryptError, validArgon2 } from '../src/lib/crypto';
import {
  createVaultKeys, unwrapWithPassphrase, unwrapWithRecovery, makePassphraseSlot, sealVault, openVault,
  parseVaultFile, VaultFormatError, formatRecoveryKey, type VaultFile,
} from '../src/lib/vault';
import { emptyData, personTombstone, type Person, type VaultData } from '../src/lib/model';
import { mergeData, canonical, purgeTombstones, TOMBSTONE_TTL_MS } from '../src/lib/merge';

const FAST = { m: 19456, t: 2, p: 1 };

function person(id: string, name: string, updatedAt: number, extra: Partial<Person> = {}): Person {
  return { id, createdAt: 1, updatedAt, name, tags: [], contacts: [], links: [], ...extra };
}
function dataWith(...people: Person[]): VaultData {
  const d = emptyData();
  for (const p of people) d.people[p.id] = p;
  return d;
}

describe('bytes', () => {
  it('base64 round-trips 1 MB and tolerates line breaks', () => {
    const big = new Uint8Array(1_000_003);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
    const s = b64(big);
    expect(hex(unb64(s))).toBe(hex(big));
    expect(hex(unb64(s.replace(/(.{60})/g, '$1\n')))).toBe(hex(big));
  });
  it('base32 round-trips 32 bytes as 52 chars and decodes tolerantly', () => {
    const k = unhex('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
    const s = base32(k);
    expect(s).toHaveLength(52);
    expect(hex(unbase32(s, 32)!)).toBe(hex(k));
    const pretty = formatRecoveryKey(k);
    expect(pretty.split('-')).toHaveLength(13);
    expect(hex(unbase32(pretty.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'l'), 32)!)).toBe(hex(k));
    expect(unbase32(s.slice(1), 32)).toBeNull();
    expect(unbase32(s.slice(0, 51) + 'Z', 32)).toBeNull(); // non-zero padding bits
    expect(unbase32(s.slice(0, 51) + 'U', 32)).toBeNull(); // U is not in the alphabet
  });
  it('gzip round-trips', async () => {
    const src = utf8('héllo '.repeat(1000));
    const z = await gzip(src);
    expect(z.length).toBeLessThan(src.length / 10);
    expect(fromUtf8(await gunzip(z))).toBe('héllo '.repeat(1000));
  });
});

describe('crypto', () => {
  it('argon2id known answers', async () => {
    const salt = unhex('000102030405060708090a0b0c0d0e0f');
    expect(hex(await argon2Raw('correct horse battery staple', salt, FAST))).toBe(KAT.fast);
    expect(hex(await argon2Raw('correct horse battery staple', salt, { m: 65536, t: 3, p: 1 }))).toBe(KAT.default);
    // NFKC: the ligature 'ﬁ' (U+FB01) normalises to 'fi'
    expect(hex(await argon2Raw('\uFB01sh', salt, FAST))).toBe(hex(await argon2Raw('fish', salt, FAST)));
  });
  it('hkdf + AES-GCM known answer', async () => {
    const key = await hkdfAesKey(unhex('11'.repeat(32)), unhex('22'.repeat(16)), 'connect/recovery/v1');
    const pt = await open(key, unhex(KAT.gcmIv), unhex(KAT.gcmCt), 'aad-1');
    expect(fromUtf8(pt)).toBe('hello connect');
  });
  it('seal/open round-trip; wrong key, aad, iv or one flipped bit all fail', async () => {
    const key = await importAesKey(randomBytes(32));
    const other = await importAesKey(randomBytes(32));
    const { iv, ct } = await seal(key, utf8('secret'), 'ctx');
    expect(iv).toHaveLength(12);
    expect(ct).toHaveLength(6 + 16);
    expect(fromUtf8(await open(key, iv, ct, 'ctx'))).toBe('secret');
    await expect(open(other, iv, ct, 'ctx')).rejects.toBeInstanceOf(DecryptError);
    await expect(open(key, iv, ct, 'ctx2')).rejects.toBeInstanceOf(DecryptError);
    await expect(open(key, randomBytes(12), ct, 'ctx')).rejects.toBeInstanceOf(DecryptError);
    const bad = ct.slice();
    bad[0]! ^= 1;
    await expect(open(key, iv, bad, 'ctx')).rejects.toBeInstanceOf(DecryptError);
  });
  it('argon2 parameter limits', () => {
    expect(validArgon2({ m: 65536, t: 3, p: 1 })).toBe(true);
    expect(validArgon2({ m: 1024, t: 3, p: 1 })).toBe(false);
    expect(validArgon2({ m: 65536, t: 1, p: 1 })).toBe(false);
    expect(validArgon2({ m: 9_999_999, t: 3, p: 1 })).toBe(false);
    expect(validArgon2({ m: 65536.5, t: 3, p: 1 })).toBe(false);
  });
});

describe('vault', () => {
  it('create, seal, parse, unlock by passphrase and by recovery key', async () => {
    const k = await createVaultKeys('pass phrase one', FAST);
    const dek = await importAesKey(k.dekRaw);
    const data = dataWith(person('a', 'Ada', 5));
    const file = await sealVault(k.vaultId, 1, k.slots, data, dek);
    const parsed = parseVaultFile(JSON.stringify(file));

    const raw1 = await unwrapWithPassphrase(parsed.vaultId, parsed.slots.passphrase, 'pass phrase one');
    expect(hex(raw1)).toBe(hex(k.dekRaw));
    const raw2 = await unwrapWithRecovery(parsed.vaultId, parsed.slots.recovery, k.recoveryKey.toLowerCase());
    expect(hex(raw2)).toBe(hex(k.dekRaw));
    expect(await openVault(parsed, await importAesKey(raw1))).toEqual(data);

    await expect(unwrapWithPassphrase(parsed.vaultId, parsed.slots.passphrase, 'pass phrase One')).rejects.toBeInstanceOf(DecryptError);
    await expect(unwrapWithRecovery(parsed.vaultId, parsed.slots.recovery, 'nonsense')).rejects.toBeInstanceOf(DecryptError);
  });
  it('detects tampering: rev, vaultId, payload swap, slot moved between vaults', async () => {
    const k = await createVaultKeys('p', FAST);
    const dek = await importAesKey(k.dekRaw);
    const f1 = await sealVault(k.vaultId, 1, k.slots, dataWith(person('a', 'old', 1)), dek);
    const f2 = await sealVault(k.vaultId, 2, k.slots, dataWith(person('a', 'new', 2)), dek);
    await expect(openVault({ ...f1, rev: 2 }, dek)).rejects.toBeInstanceOf(DecryptError);
    await expect(openVault({ ...f2, payload: f1.payload }, dek)).rejects.toBeInstanceOf(DecryptError);
    await expect(openVault({ ...f1, vaultId: crypto.randomUUID() }, dek)).rejects.toBeInstanceOf(DecryptError);
    await expect(unwrapWithPassphrase(crypto.randomUUID(), k.slots.passphrase, 'p')).rejects.toBeInstanceOf(DecryptError);
  });
  it('changing the passphrase re-wraps the same data key', async () => {
    const k = await createVaultKeys('old', FAST);
    const slot = await makePassphraseSlot(k.vaultId, k.dekRaw, 'new', FAST);
    expect(hex(await unwrapWithPassphrase(k.vaultId, slot, 'new'))).toBe(hex(k.dekRaw));
    await expect(unwrapWithPassphrase(k.vaultId, slot, 'old')).rejects.toBeInstanceOf(DecryptError);
  });
  it('parseVaultFile rejects malformed input and flags newer versions', async () => {
    const k = await createVaultKeys('p', FAST);
    const good = await sealVault(k.vaultId, 1, k.slots, emptyData(), await importAesKey(k.dekRaw));
    const bad = (patch: (f: any) => void): string => {
      const c = JSON.parse(JSON.stringify(good));
      patch(c);
      return JSON.stringify(c);
    };
    const kind = (text: string) => {
      try { parseVaultFile(text); return 'ok'; } catch (e) { return (e as VaultFormatError).kind; }
    };
    expect(kind(JSON.stringify(good))).toBe('ok');
    expect(kind('not json')).toBe('invalid');
    expect(kind('{}')).toBe('invalid');
    expect(kind(bad((f) => { f.version = 2; }))).toBe('newer');
    expect(kind(bad((f) => { f.rev = 0; }))).toBe('invalid');
    expect(kind(bad((f) => { f.slots.passphrase.m = 8; }))).toBe('invalid');
    expect(kind(bad((f) => { f.slots.passphrase.m = 99999999; }))).toBe('invalid');
    expect(kind(bad((f) => { f.slots.passphrase.salt = 'AAAA'; }))).toBe('invalid');
    expect(kind(bad((f) => { delete f.slots.recovery; }))).toBe('invalid');
    expect(kind(bad((f) => { f.payload.ct = '***'; }))).toBe('invalid');
    expect(kind(bad((f) => { f.payload.alg = 'none'; }))).toBe('invalid');
  });
  it('frozen vector: a vault written by version 1 must open forever', async () => {
    const file = parseVaultFile(JSON.stringify(VECTOR.file));
    const raw = await unwrapWithPassphrase(file.vaultId, file.slots.passphrase, VECTOR.passphrase);
    const data = await openVault(file, await importAesKey(raw));
    expect(data.people['p1']!.name).toBe('Ada Lovelace');
    const raw2 = await unwrapWithRecovery(file.vaultId, file.slots.recovery, VECTOR.recoveryKey);
    expect(hex(raw2)).toBe(hex(raw));
  });
});

describe('merge', () => {
  const now = 1_800_000_000_000;
  it('is commutative and idempotent, and reports who won', () => {
    const a = dataWith(person('1', 'A-new', 20), person('2', 'B', 10), person('3', 'only-local', 5));
    const b = dataWith(person('1', 'A-old', 10), person('2', 'B-new', 30), person('4', 'only-remote', 5));
    const ab = mergeData(a, b, now);
    const ba = mergeData(b, a, now);
    expect(canonical(ab.data)).toBe(canonical(ba.data));
    expect(ab.data.people['1']!.name).toBe('A-new');
    expect(ab.data.people['2']!.name).toBe('B-new');
    expect(Object.keys(ab.data.people).sort()).toEqual(['1', '2', '3', '4']);
    expect(ab).toMatchObject({ localWon: true, remoteWon: true });
    const again = mergeData(ab.data, b, now);
    expect(canonical(again.data)).toBe(canonical(ab.data));
    expect(again).toMatchObject({ localWon: true, remoteWon: false });
    expect(mergeData(ab.data, ab.data, now)).toMatchObject({ localWon: false, remoteWon: false });
  });
  it('same timestamp: deletion beats edit, otherwise a deterministic pick', () => {
    const T = now - 60_000;
    const live = person('1', 'X', T + 10);
    const dead = personTombstone(person('1', 'X', T + 5), T + 10);
    expect(mergeData(dataWith(live), dataWith(dead), now).data.people['1']!.deletedAt).toBe(T + 10);
    expect(mergeData(dataWith(dead), dataWith(live), now).data.people['1']!.deletedAt).toBe(T + 10);
    const x = person('1', 'X', T + 10);
    const y = person('1', 'Y', T + 10);
    expect(mergeData(dataWith(x), dataWith(y), now).data.people['1']!.name)
      .toBe(mergeData(dataWith(y), dataWith(x), now).data.people['1']!.name);
  });
  it('a newer edit resurrects over an older deletion; a newer deletion wins over an older edit', () => {
    const T = now - 60_000;
    const dead = personTombstone(person('1', 'X', T + 5), T + 10);
    expect(mergeData(dataWith(person('1', 'X2', T + 11)), dataWith(dead), now).data.people['1']!.deletedAt).toBeUndefined();
    expect(mergeData(dataWith(person('1', 'X2', T + 9)), dataWith(dead), now).data.people['1']!.deletedAt).toBe(T + 10);
  });
  it('settings are last-writer-wins as a whole', () => {
    const a = { ...emptyData(), settings: { updatedAt: 5, x: 1 } };
    const b = { ...emptyData(), settings: { updatedAt: 6, y: 2 } };
    expect(mergeData(a, b, now).data.settings).toEqual({ updatedAt: 6, y: 2 });
    expect(mergeData(a, b, now)).toMatchObject({ localWon: false, remoteWon: true });
  });
  it('expired tombstones are purged on both sides before comparing', () => {
    const oldDead = personTombstone(person('1', 'X', 1), now - TOMBSTONE_TTL_MS - 1);
    const freshDead = personTombstone(person('2', 'Y', 1), now - 1000);
    const local = dataWith(oldDead, freshDead);
    expect(Object.keys(purgeTombstones(local, now).people)).toEqual(['2']);
    const m = mergeData(local, dataWith(freshDead), now);
    expect(m).toMatchObject({ localWon: false, remoteWon: false });
    const untouched = dataWith(freshDead);
    expect(purgeTombstones(untouched, now)).toBe(untouched);
  });
  it('canonical ignores key order and undefined', () => {
    expect(canonical({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
  });
});

// ---- frozen values (generated once by scripts/make-vectors.ts; never regenerate) ----
const KAT = {
  fast: '818259b6310026a8e0dbac5d2e6927abcfdb07b32258fac4f61b18b80f929085',
  default: '0d1a3c6523c8f06e4e0af9c515aa5b5448cfebd6838f2d52c3d8b6ef8ddc3c2e',
  gcmIv: '421b413f45e73d5ca369ec17',
  gcmCt: '93e86d8c8e7a092fa3341f9976e5eb33475d5d48904464d3966096fc0e',
};
const VECTOR: { passphrase: string; recoveryKey: string; file: VaultFile } = {
  "passphrase": "correct horse battery staple",
  "recoveryKey": "7Y58-742S-QQ0P-YVSH-F7RK-SGWG-7B3R-JEB2-D4WM-9H20-7AJZ-QAJ7-6EE0",
  "file": {
    "format": "connect-vault",
    "version": 1,
    "vaultId": "e9acf807-84a7-4143-9b1b-b44bb0ca2032",
    "rev": 1,
    "slots": {
      "updatedAt": 1767052800000,
      "passphrase": {
        "kdf": "argon2id",
        "m": 19456,
        "t": 2,
        "p": 1,
        "salt": "iOwzobKNCl0R3f2HhpvINA==",
        "iv": "cbSRGqajT5isZWMX",
        "wrapped": "bishNGje0P5gQx5HP2ayT2EX1k/rGldzF6KFDoWrQRi9/uCLYA1F6SNOByMf4wHA"
      },
      "recovery": {
        "kdf": "hkdf-sha256",
        "salt": "t1aQSnAUv4khnQ4E2/Jh5g==",
        "iv": "NEfwlq6LnLZuMJKf",
        "wrapped": "9keHnt3XV/k/y8Q/foZowlzB+HpmLM2XPEq+7S8GDCrbu1iBh6dNOMsT21+GfwiB"
      }
    },
    "payload": {
      "alg": "A256GCM",
      "zip": "gzip",
      "iv": "Y5S6BCqXI0adNJu7",
      "ct": "8ZWVObUzkyhre8eqbHG5gU8GD6IIE2DIjLLNj1h0diqovBfVOYVbdVvRnFpPEi99kQ3VaFYrZaYbfDsoQBc1+dqy1mUvLalEQOlZPGv8dhp5G53J+NW9cVNE4ETGubvaXQ9i2JJ7UKfq7X+PxyfbhqsH6+JtMEmkdUm4faCx5Od75KhkorbqzxK0AGgAkeF25/NBjjAxFovCpZ+Bl0dkPpwOJ2vhG3ZRpMjeHbLPGn6ibC9BOHq6y27CuUi0hnsYqPsiEhMGseeuZmVYRVQxv0ZUgNPy2PuJ75iYPpcFUx7MfX2O6kRffoI7yd4vrHuslV5tkuJYO4qt8Qy8GUCReT7yyQJyIruyIxa7NttQNgJiaNDzpz8hhovgeZXf"
    }
  }
};
