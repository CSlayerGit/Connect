// The vault container: key slots + encrypted payload. This file defines the on-disk / on-GitHub format.
import { type Bytes, b64, unb64, utf8, fromUtf8, randomBytes, base32, unbase32, gzip, gunzip } from './bytes';
import {
  type Argon2Params, DEFAULT_ARGON2, DecryptError, validArgon2, argon2Raw, hkdfAesKey, importAesKey, seal, open,
} from './crypto';
import { type VaultData, SCHEMA } from './model';

export const FORMAT = 'connect-vault';
export const VERSION = 1;
const RECOVERY_INFO = 'connect/recovery/v1';

export interface PassphraseSlot {
  kdf: 'argon2id';
  m: number;
  t: number;
  p: number;
  salt: string; // base64, 16 bytes
  iv: string; // base64, 12 bytes
  wrapped: string; // base64, 48 bytes (32-byte key + 16-byte tag)
}

export interface RecoverySlot {
  kdf: 'hkdf-sha256';
  salt: string;
  iv: string;
  wrapped: string;
}

export interface Slots {
  updatedAt: number; // last-writer-wins as a whole
  passphrase: PassphraseSlot;
  recovery: RecoverySlot;
}

export interface VaultFile {
  format: typeof FORMAT;
  version: number;
  vaultId: string;
  rev: number;
  slots: Slots;
  payload: { alg: 'A256GCM'; zip: 'gzip'; iv: string; ct: string };
}

export class VaultFormatError extends Error {
  constructor(public kind: 'invalid' | 'newer', detail: string) {
    super(`vault ${kind}: ${detail}`);
    this.name = 'VaultFormatError';
  }
}

// ---- associated data: binds every ciphertext to its vault, purpose and revision ----
export const aadSlot = (vaultId: string, slot: 'passphrase' | 'recovery' | 'prf') =>
  `${FORMAT}/v${VERSION}/${vaultId}/slot/${slot}`;
export const aadPayload = (vaultId: string, rev: number) => `${FORMAT}/v${VERSION}/${vaultId}/payload/${rev}`;
export const aadDevice = (vaultId: string) => `connect-device/v1/${vaultId}/secret`;

// ---- key slots ----
export async function makePassphraseSlot(
  vaultId: string, dekRaw: Bytes, passphrase: string, params: Argon2Params = DEFAULT_ARGON2,
): Promise<PassphraseSlot> {
  const salt = randomBytes(16);
  const kekRaw = await argon2Raw(passphrase, salt, params);
  const kek = await importAesKey(kekRaw);
  kekRaw.fill(0);
  const { iv, ct } = await seal(kek, dekRaw, aadSlot(vaultId, 'passphrase'));
  return { kdf: 'argon2id', m: params.m, t: params.t, p: params.p, salt: b64(salt), iv: b64(iv), wrapped: b64(ct) };
}

/** Throws DecryptError when the passphrase is wrong. */
export async function unwrapWithPassphrase(vaultId: string, slot: PassphraseSlot, passphrase: string): Promise<Bytes> {
  const kekRaw = await argon2Raw(passphrase, unb64(slot.salt), { m: slot.m, t: slot.t, p: slot.p });
  const kek = await importAesKey(kekRaw);
  kekRaw.fill(0);
  return open(kek, unb64(slot.iv), unb64(slot.wrapped), aadSlot(vaultId, 'passphrase'));
}

/** The recovery key is 32 random bytes shown as 13 groups of 4 Crockford base32 characters. */
export function formatRecoveryKey(secret: Bytes): string {
  return base32(secret).match(/.{1,4}/g)!.join('-');
}

export async function makeRecoverySlot(vaultId: string, dekRaw: Bytes): Promise<{ slot: RecoverySlot; recoveryKey: string }> {
  const secret = randomBytes(32);
  const salt = randomBytes(16);
  const kek = await hkdfAesKey(secret, salt, RECOVERY_INFO);
  const { iv, ct } = await seal(kek, dekRaw, aadSlot(vaultId, 'recovery'));
  const recoveryKey = formatRecoveryKey(secret);
  secret.fill(0);
  return { slot: { kdf: 'hkdf-sha256', salt: b64(salt), iv: b64(iv), wrapped: b64(ct) }, recoveryKey };
}

/** Throws DecryptError when the key is wrong or malformed. */
export async function unwrapWithRecovery(vaultId: string, slot: RecoverySlot, recoveryKey: string): Promise<Bytes> {
  const secret = unbase32(recoveryKey, 32);
  if (!secret) throw new DecryptError();
  const kek = await hkdfAesKey(secret, unb64(slot.salt), RECOVERY_INFO);
  secret.fill(0);
  return open(kek, unb64(slot.iv), unb64(slot.wrapped), aadSlot(vaultId, 'recovery'));
}

/** Brand-new vault: random data key, passphrase slot, recovery slot. */
export async function createVaultKeys(passphrase: string, params: Argon2Params = DEFAULT_ARGON2) {
  const vaultId = crypto.randomUUID();
  const dekRaw = randomBytes(32);
  const passphraseSlot = await makePassphraseSlot(vaultId, dekRaw, passphrase, params);
  const { slot: recovery, recoveryKey } = await makeRecoverySlot(vaultId, dekRaw);
  const slots: Slots = { updatedAt: Date.now(), passphrase: passphraseSlot, recovery };
  return { vaultId, dekRaw, slots, recoveryKey };
}

// ---- payload ----
export async function sealVault(
  vaultId: string, rev: number, slots: Slots, data: VaultData, dek: CryptoKey,
): Promise<VaultFile> {
  const plain = await gzip(utf8(JSON.stringify(data)));
  const { iv, ct } = await seal(dek, plain, aadPayload(vaultId, rev));
  return { format: FORMAT, version: VERSION, vaultId, rev, slots, payload: { alg: 'A256GCM', zip: 'gzip', iv: b64(iv), ct: b64(ct) } };
}

/** Throws DecryptError (wrong key / tampered) or VaultFormatError. */
export async function openVault(file: VaultFile, dek: CryptoKey): Promise<VaultData> {
  const plain = await open(dek, unb64(file.payload.iv), unb64(file.payload.ct), aadPayload(file.vaultId, file.rev));
  let data: unknown;
  try {
    data = JSON.parse(fromUtf8(await gunzip(plain)));
  } catch {
    throw new VaultFormatError('invalid', 'payload is not gzip JSON');
  }
  const d = data as Partial<VaultData>;
  if (!d || typeof d !== 'object' || typeof d.schema !== 'number') throw new VaultFormatError('invalid', 'payload shape');
  if (d.schema > SCHEMA) throw new VaultFormatError('newer', `data schema ${d.schema}`);
  if (!isObj(d.people) || !isObj(d.interactions) || !isObj(d.settings)) throw new VaultFormatError('invalid', 'payload shape');
  return migrate(d as VaultData);
}

/** Upgrade older data schemas in place. Add a case per schema bump; never remove one. */
export function migrate(data: VaultData): VaultData {
  // if (data.schema === 1) { ...; data = { ...data, schema: 2 }; }
  return data;
}

// ---- parsing untrusted text from GitHub or a backup file ----
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isB64 = (v: unknown, bytes?: number): v is string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(v) || v.length % 4 !== 0) return false;
  if (bytes === undefined) return v.length > 0;
  return v.length === Math.ceil(bytes / 3) * 4;
};

export function parseVaultFile(text: string): VaultFile {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new VaultFormatError('invalid', 'not JSON');
  }
  if (!isObj(v) || v.format !== FORMAT) throw new VaultFormatError('invalid', 'not a Connect vault');
  if (!Number.isInteger(v.version) || (v.version as number) < 1) throw new VaultFormatError('invalid', 'version');
  if ((v.version as number) > VERSION) throw new VaultFormatError('newer', `container version ${v.version}`);
  if (typeof v.vaultId !== 'string' || !/^[0-9a-f-]{36}$/.test(v.vaultId)) throw new VaultFormatError('invalid', 'vaultId');
  if (!Number.isInteger(v.rev) || (v.rev as number) < 1) throw new VaultFormatError('invalid', 'rev');
  const s = v.slots;
  if (!isObj(s) || typeof s.updatedAt !== 'number') throw new VaultFormatError('invalid', 'slots');
  const ps = s.passphrase;
  if (
    !isObj(ps) || ps.kdf !== 'argon2id' ||
    !validArgon2({ m: ps.m as number, t: ps.t as number, p: ps.p as number }) ||
    !isB64(ps.salt, 16) || !isB64(ps.iv, 12) || !isB64(ps.wrapped, 48)
  ) throw new VaultFormatError('invalid', 'passphrase slot');
  const rs = s.recovery;
  if (!isObj(rs) || rs.kdf !== 'hkdf-sha256' || !isB64(rs.salt, 16) || !isB64(rs.iv, 12) || !isB64(rs.wrapped, 48)) {
    throw new VaultFormatError('invalid', 'recovery slot');
  }
  const p = v.payload;
  if (!isObj(p) || p.alg !== 'A256GCM' || p.zip !== 'gzip' || !isB64(p.iv, 12) || !isB64(p.ct)) {
    throw new VaultFormatError('invalid', 'payload');
  }
  return v as unknown as VaultFile;
}
