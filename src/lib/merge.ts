// Deterministic, commutative, idempotent merge of two copies of the vault data.
import type { Rec, VaultData, Settings } from './model';

export const TOMBSTONE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

/** JSON with object keys sorted, so equal values always produce equal strings. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

/** -1: a wins, 1: b wins, 0: identical. */
function compare(a: { updatedAt: number; deletedAt?: number }, b: { updatedAt: number; deletedAt?: number }): -1 | 0 | 1 {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
  const ca = canonical(a);
  const cb = canonical(b);
  if (ca === cb) return 0;
  const da = a.deletedAt !== undefined;
  const db = b.deletedAt !== undefined;
  if (da !== db) return da ? -1 : 1; // same timestamp: the deletion wins
  return ca > cb ? -1 : 1; // arbitrary but identical on every device
}

function mergeMap<T extends Rec>(a: Record<string, T>, b: Record<string, T>, flags: Flags): Record<string, T> {
  const out: Record<string, T> = {};
  for (const id of Object.keys(a)) {
    const x = a[id]!;
    const y = b[id];
    if (!y) { out[id] = x; flags.localWon = true; continue; }
    const c = compare(x, y);
    out[id] = c === 1 ? y : x;
    if (c === -1) flags.localWon = true;
    if (c === 1) flags.remoteWon = true;
  }
  for (const id of Object.keys(b)) {
    if (!(id in a)) { out[id] = b[id]!; flags.remoteWon = true; }
  }
  return out;
}

interface Flags { localWon: boolean; remoteWon: boolean }

export interface MergeResult extends Flags {
  data: VaultData;
}

/** Drop tombstones older than the TTL. Returns the same object when nothing changes. */
export function purgeTombstones(data: VaultData, now: number): VaultData {
  const cutoff = now - TOMBSTONE_TTL_MS;
  const keep = <T extends Rec>(m: Record<string, T>): Record<string, T> => {
    let changed = false;
    const out: Record<string, T> = {};
    for (const [id, r] of Object.entries(m)) {
      if (r.deletedAt !== undefined && r.deletedAt < cutoff) changed = true;
      else out[id] = r;
    }
    return changed ? out : m;
  };
  const people = keep(data.people);
  const interactions = keep(data.interactions);
  return people === data.people && interactions === data.interactions ? data : { ...data, people, interactions };
}

/**
 * localWon  = local holds something remote lacks, so the merged result must be pushed.
 * remoteWon = remote holds something local lacks, so the UI and the local copy must update.
 */
export function mergeData(localIn: VaultData, remoteIn: VaultData, now: number): MergeResult {
  const local = purgeTombstones(localIn, now);
  const remote = purgeTombstones(remoteIn, now);
  const flags: Flags = { localWon: false, remoteWon: false };
  const people = mergeMap(local.people, remote.people, flags);
  const interactions = mergeMap(local.interactions, remote.interactions, flags);
  const sc = compare(local.settings, remote.settings);
  const settings: Settings = sc === 1 ? remote.settings : local.settings;
  if (sc === -1) flags.localWon = true;
  if (sc === 1) flags.remoteWon = true;
  const schema = Math.max(local.schema, remote.schema);
  return { data: { schema, people, interactions, settings }, ...flags };
}

/** Highest timestamp anywhere in the data; seeds the hybrid logical clock. */
export function maxTimestamp(data: VaultData): number {
  let m = data.settings.updatedAt || 0;
  for (const r of Object.values(data.people)) if (r.updatedAt > m) m = r.updatedAt;
  for (const r of Object.values(data.interactions)) if (r.updatedAt > m) m = r.updatedAt;
  return m;
}
