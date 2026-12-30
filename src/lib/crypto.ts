// All symmetric crypto goes through these four functions. AES-256-GCM, 96-bit random IV, 128-bit tag.
import { argon2id } from 'hash-wasm';
import { type Bytes, randomBytes, utf8 } from './bytes';

export class DecryptError extends Error {
  constructor() {
    super('decrypt failed');
    this.name = 'DecryptError';
  }
}

export interface Sealed {
  iv: Bytes;
  ct: Bytes; // ciphertext with the 16-byte tag appended (WebCrypto layout)
}

export interface Argon2Params {
  m: number; // memory in KiB
  t: number; // iterations
  p: number; // parallelism
}

export const DEFAULT_ARGON2: Argon2Params = { m: 65536, t: 3, p: 1 };
export const ARGON2_LIMITS = { mMin: 19456, mMax: 262144, tMin: 2, tMax: 10, pMin: 1, pMax: 4 };

export function validArgon2(x: Argon2Params): boolean {
  const L = ARGON2_LIMITS;
  return (
    Number.isInteger(x.m) && x.m >= L.mMin && x.m <= L.mMax &&
    Number.isInteger(x.t) && x.t >= L.tMin && x.t <= L.tMax &&
    Number.isInteger(x.p) && x.p >= L.pMin && x.p <= L.pMax
  );
}

/** Non-extractable AES-GCM key from 32 raw bytes. */
export function importAesKey(raw: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Passphrase -> 32 bytes. The passphrase is NFKC-normalised and otherwise used exactly as typed. */
export async function argon2Raw(passphrase: string, salt: Bytes, params: Argon2Params): Promise<Bytes> {
  const out = await argon2id({
    password: passphrase.normalize('NFKC'),
    salt,
    parallelism: params.p,
    iterations: params.t,
    memorySize: params.m,
    hashLength: 32,
    outputType: 'binary',
  });
  return new Uint8Array(out);
}

/** High-entropy secret (recovery key, WebAuthn PRF output) -> non-extractable AES-GCM key. */
export async function hkdfAesKey(ikm: Bytes, salt: Bytes, info: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function seal(key: CryptoKey, plaintext: Bytes, aad: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 },
    key,
    plaintext,
  );
  return { iv, ct: new Uint8Array(ct) };
}

export async function open(key: CryptoKey, iv: Bytes, ct: Bytes, aad: string): Promise<Bytes> {
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 },
      key,
      ct,
    );
    return new Uint8Array(pt);
  } catch {
    throw new DecryptError();
  }
}
