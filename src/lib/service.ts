// Device-level flows: first-time setup, joining from another device, unlock, key changes, wipe.
// Framework-free. The UI store calls these and keeps the returned `Unlocked` in memory until lock.
import { type Bytes, b64, unb64, utf8, fromUtf8, randomBytes } from './bytes';
import { type Argon2Params, DEFAULT_ARGON2, DecryptError, hkdfAesKey, importAesKey, seal, open } from './crypto';
import {
  type Slots, type VaultFile, aadDevice, aadSlot, createVaultKeys, makePassphraseSlot, makeRecoverySlot,
  openVault, parseVaultFile, unwrapWithPassphrase, unwrapWithRecovery,
} from './vault';
import { type GitHubClient, type RepoInfo, createGitHub } from './github';
import { emptyData } from './model';
import { Session } from './session';
import { type LocalRecord, SyncEngine, SyncError } from './sync';
import { idbClear, idbGet, idbSet } from './idb';
import { createPrfCredential, getPrfOutput } from './webauthn';

const K_DEVICE = 'device';
const K_LOCAL = 'local';
const PRF_INFO = 'connect/prf/v1';

/** Test seams. Production code never touches these. */
export const env: { fetch?: typeof fetch; argon2: Argon2Params } = { argon2: DEFAULT_ARGON2 };

export interface Connection {
  owner: string;
  repo: string;
  token: string;
}

export interface PrfSlot {
  credentialId: string; // base64
  prfSalt: string; // base64, 32 bytes, the PRF input
  hkdfSalt: string; // base64, 16 bytes
  iv: string;
  wrapped: string;
}

/** IndexedDB 'device'. Everything sensitive in it is encrypted under the vault's data key. */
export interface DeviceRecord {
  v: 1;
  vaultId: string;
  secret: { iv: string; ct: string }; // AES-GCM(dataKey, JSON Connection), AAD aadDevice(vaultId)
  prf: PrfSlot | null;
  tokenExpiresOn: string | null; // 'YYYY-MM-DD' the owner typed, for the renewal reminder
}

export interface Unlocked {
  session: Session;
  engine: SyncEngine;
  connection: Connection;
}

export type Secret = { passphrase: string } | { recoveryKey: string } | { prfOutput: Bytes };

export type ServiceErrorKind =
  | 'wrong-secret' // passphrase, recovery key or biometric key did not open the vault
  | 'no-device' // nothing is set up on this device
  | 'no-biometrics' // biometric unlock is not enabled on this device
  | 'vault-exists' // tried to create a vault where one already exists
  | 'repo-public' // refusing to use a public repository
  | 'repo-readonly' // token cannot write
  | 'local-corrupt'; // the device copy cannot be read with the right key

export class ServiceError extends Error {
  constructor(public kind: ServiceErrorKind) {
    super(`service ${kind}`);
    this.name = 'ServiceError';
  }
}

const client = (c: Connection): GitHubClient => createGitHub({ ...c, fetch: env.fetch });

// Only one engine may write the device copy at a time. `live` is the engine of the current session;
// `closing` is a just-locked session that may still be finishing its last save and push.
let live: SyncEngine | null = null;
let closing: { engine: SyncEngine; work: Promise<unknown> } | null = null;
const HANDOVER_MS = 8000;

/**
 * Called by store.lock(). `work` is the locked session's final flush and background push.
 * The next unlock waits for it (at most 8 seconds), then retires that engine.
 */
export function release(u: Unlocked, work: Promise<unknown>): void {
  if (live === u.engine) live = null;
  closing = { engine: u.engine, work };
}

async function settle(): Promise<void> {
  const c = closing;
  closing = null;
  if (c) {
    await Promise.race([c.work.catch(() => undefined), new Promise((r) => setTimeout(r, HANDOVER_MS))]);
    c.engine.dispose();
  }
}

/** A new session is the only writer: retire whichever engine was live before it. */
function track(u: Unlocked): Unlocked {
  if (live !== u.engine) live?.dispose();
  live = u.engine;
  return u;
}
const saveLocal = (r: LocalRecord) => idbSet(K_LOCAL, r);

export async function loadDevice(): Promise<DeviceRecord | null> {
  const d = await idbGet<DeviceRecord>(K_DEVICE);
  const l = await idbGet<LocalRecord>(K_LOCAL);
  return d && l ? d : null;
}

export interface Probe {
  repo: RepoInfo;
  remote: { sha: string; etag: string | null; file: VaultFile } | null;
}

/**
 * Setup step 1: check the token and repository, and see whether a vault is already there.
 * Throws GitHubError (auth / not-found / forbidden / network), ServiceError (repo-public / repo-readonly)
 * or VaultFormatError (vault.json exists but is not a Connect vault this version can read).
 */
export async function probe(conn: Connection): Promise<Probe> {
  const gh = client(conn);
  const repo = await gh.getRepo();
  if (!repo.isPrivate) throw new ServiceError('repo-public');
  if (!repo.canPush) throw new ServiceError('repo-readonly');
  const res = await gh.getFile();
  if (res.status !== 'ok') return { repo, remote: null };
  return { repo, remote: { sha: res.sha, etag: res.etag, file: parseVaultFile(res.text) } };
}

async function unwrap(vaultId: string, slots: Slots, device: DeviceRecord | null, secret: Secret): Promise<Bytes> {
  try {
    if ('passphrase' in secret) return await unwrapWithPassphrase(vaultId, slots.passphrase, secret.passphrase);
    if ('recoveryKey' in secret) return await unwrapWithRecovery(vaultId, slots.recovery, secret.recoveryKey);
    if (!device?.prf) throw new ServiceError('no-biometrics');
    const kek = await hkdfAesKey(secret.prfOutput, unb64(device.prf.hkdfSalt), PRF_INFO);
    return await open(kek, unb64(device.prf.iv), unb64(device.prf.wrapped), aadSlot(vaultId, 'prf'));
  } catch (e) {
    if (e instanceof DecryptError) throw new ServiceError('wrong-secret');
    throw e;
  }
}

async function sealConnection(dek: CryptoKey, vaultId: string, conn: Connection): Promise<DeviceRecord['secret']> {
  const { iv, ct } = await seal(dek, utf8(JSON.stringify(conn)), aadDevice(vaultId));
  return { iv: b64(iv), ct: b64(ct) };
}

function requestPersistence(): void {
  try {
    void navigator.storage?.persist?.();
  } catch { /* not available */ }
}

/** Setup, new vault. The returned recovery key is shown once and never stored. */
export async function createVault(conn: Connection, passphrase: string): Promise<{ unlocked: Unlocked; recoveryKey: string; syncError: SyncError | null }> {
  await settle();
  const gh = client(conn);
  if ((await gh.getFile()).status !== 'missing') throw new ServiceError('vault-exists');
  const k = await createVaultKeys(passphrase, env.argon2);
  const dek = await importAesKey(k.dekRaw);
  k.dekRaw.fill(0);
  const device: DeviceRecord = { v: 1, vaultId: k.vaultId, secret: await sealConnection(dek, k.vaultId, conn), prf: null, tokenExpiresOn: null };
  const session = new Session(k.vaultId, dek, k.slots, 0, emptyData());
  const engine = new SyncEngine({ gh, session, record: { dirty: true, remoteSha: null, etag: null, lastSyncAt: null }, save: saveLocal });
  await engine.flush();
  await idbSet(K_DEVICE, device);
  requestPersistence();
  let syncError: SyncError | null = null;
  try {
    await engine.sync();
  } catch (e) {
    syncError = e as SyncError; // the vault exists on this device and will be pushed by the next sync
  }
  return { unlocked: track({ session, engine, connection: { ...conn } }), recoveryKey: k.recoveryKey, syncError };
}

/** Setup, existing vault: `remote` comes from probe(). */
export async function joinVault(conn: Connection, remote: NonNullable<Probe['remote']>, secret: Secret): Promise<Unlocked> {
  await settle();
  const { file } = remote;
  const dekRaw = await unwrap(file.vaultId, file.slots, null, secret);
  const dek = await importAesKey(dekRaw);
  dekRaw.fill(0);
  let data;
  try {
    data = await openVault(file, dek);
  } catch (e) {
    if (e instanceof DecryptError) throw new SyncError('remote-invalid');
    throw e;
  }
  const device: DeviceRecord = { v: 1, vaultId: file.vaultId, secret: await sealConnection(dek, file.vaultId, conn), prf: null, tokenExpiresOn: null };
  const record: LocalRecord = { file, dirty: false, remoteSha: remote.sha, etag: remote.etag, lastSyncAt: Date.now() };
  await saveLocal(record);
  await idbSet(K_DEVICE, device);
  requestPersistence();
  const session = new Session(file.vaultId, dek, file.slots, file.rev, data);
  const engine = new SyncEngine({ gh: client(conn), session, record, save: saveLocal });
  return track({ session, engine, connection: { ...conn } });
}

/** Everyday unlock from the device copy. Works offline. */
export async function unlock(secret: Secret): Promise<Unlocked> {
  await settle();
  const device = await idbGet<DeviceRecord>(K_DEVICE);
  const local = await idbGet<LocalRecord>(K_LOCAL);
  if (!device || !local) throw new ServiceError('no-device');
  const { file } = local;
  const dekRaw = await unwrap(file.vaultId, file.slots, device, secret);
  const dek = await importAesKey(dekRaw);
  dekRaw.fill(0);
  let conn: Connection;
  let data;
  try {
    data = await openVault(file, dek);
    conn = JSON.parse(fromUtf8(await open(dek, unb64(device.secret.iv), unb64(device.secret.ct), aadDevice(file.vaultId)))) as Connection;
  } catch {
    throw new ServiceError('local-corrupt');
  }
  const session = new Session(file.vaultId, dek, file.slots, file.rev - (local.dirty ? 1 : 0), data);
  const engine = new SyncEngine({ gh: client(conn), session, record: local, save: saveLocal });
  return track({ session, engine, connection: conn });
}

/** Biometric unlock: prompts Face ID / Touch ID / fingerprint, then unlocks. */
export async function unlockWithBiometrics(getPrf: typeof getPrfOutput = getPrfOutput): Promise<Unlocked> {
  const device = await idbGet<DeviceRecord>(K_DEVICE);
  if (!device?.prf) throw new ServiceError('no-biometrics');
  const prfOutput = await getPrf(unb64(device.prf.credentialId), unb64(device.prf.prfSalt));
  try {
    return await unlock({ prfOutput });
  } finally {
    prfOutput.fill(0);
  }
}

/** Change the passphrase. `proof` is the current passphrase, or the recovery key when it was forgotten. */
export async function setPassphrase(u: Unlocked, proof: Secret, next: string): Promise<void> {
  const { session } = u;
  const dekRaw = await unwrap(session.vaultId, session.slots, await idbGet<DeviceRecord>(K_DEVICE) ?? null, proof);
  const slot = await makePassphraseSlot(session.vaultId, dekRaw, next, env.argon2);
  dekRaw.fill(0);
  session.setSlots({ ...session.slots, passphrase: slot, updatedAt: session.now() });
  await u.engine.flush();
}

/** Replace the recovery key. The old one stops working once this syncs. Returns the new key to show once. */
export async function newRecoveryKey(u: Unlocked, proof: Secret): Promise<string> {
  const { session } = u;
  const dekRaw = await unwrap(session.vaultId, session.slots, await idbGet<DeviceRecord>(K_DEVICE) ?? null, proof);
  const { slot, recoveryKey } = await makeRecoverySlot(session.vaultId, dekRaw);
  dekRaw.fill(0);
  session.setSlots({ ...session.slots, recovery: slot, updatedAt: session.now() });
  await u.engine.flush();
  return recoveryKey;
}

/** Turn on biometric unlock for this device only. Throws BiometricError when the platform cannot do it. */
export async function enableBiometrics(u: Unlocked, proof: Secret, create: typeof createPrfCredential = createPrfCredential): Promise<void> {
  const { session } = u;
  const device = await idbGet<DeviceRecord>(K_DEVICE);
  if (!device) throw new ServiceError('no-device');
  const dekRaw = await unwrap(session.vaultId, session.slots, device, proof); // verify first, prompt second
  try {
    const cred = await create(session.vaultId);
    const hkdfSalt = randomBytes(16);
    const kek = await hkdfAesKey(cred.prfOutput, hkdfSalt, PRF_INFO);
    cred.prfOutput.fill(0);
    const { iv, ct } = await seal(kek, dekRaw, aadSlot(session.vaultId, 'prf'));
    const prf: PrfSlot = { credentialId: b64(cred.credentialId), prfSalt: b64(cred.prfSalt), hkdfSalt: b64(hkdfSalt), iv: b64(iv), wrapped: b64(ct) };
    await idbSet(K_DEVICE, { ...device, prf } satisfies DeviceRecord);
  } finally {
    dekRaw.fill(0);
  }
}

export async function disableBiometrics(): Promise<void> {
  const device = await idbGet<DeviceRecord>(K_DEVICE);
  if (device) await idbSet(K_DEVICE, { ...device, prf: null } satisfies DeviceRecord);
}

/** Replace the GitHub token (after expiry or rotation). Validates it before saving. */
export async function updateToken(u: Unlocked, token: string, tokenExpiresOn: string | null = null): Promise<void> {
  const conn: Connection = { ...u.connection, token };
  const gh = client(conn);
  const repo = await gh.getRepo();
  if (!repo.isPrivate) throw new ServiceError('repo-public');
  if (!repo.canPush) throw new ServiceError('repo-readonly');
  const device = await idbGet<DeviceRecord>(K_DEVICE);
  if (!device) throw new ServiceError('no-device');
  await idbSet(K_DEVICE, { ...device, tokenExpiresOn, secret: await sealConnection(u.session.dek, u.session.vaultId, conn) } satisfies DeviceRecord);
  u.connection.token = token;
  u.engine.setClient(gh);
}

/** Remember when the token expires (or null), for the renewal reminder. Setup calls this after createVault / joinVault. */
export async function setTokenExpiry(tokenExpiresOn: string | null): Promise<void> {
  const device = await idbGet<DeviceRecord>(K_DEVICE);
  if (device) await idbSet(K_DEVICE, { ...device, tokenExpiresOn } satisfies DeviceRecord);
}

/** Live repository facts for the Sync page (name, size in KB). Throws GitHubError. */
export function repoInfo(u: Unlocked): Promise<RepoInfo> {
  return client(u.connection).getRepo();
}

/** Remove everything Connect stored on this device. The vault on GitHub is untouched. */
export async function wipeDevice(): Promise<void> {
  await settle();
  live?.dispose(); // no engine may write after the wipe
  live = null;
  await idbClear();
  try {
    localStorage.clear();
  } catch { /* not available */ }
}
