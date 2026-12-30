// The unlocked vault in memory. Framework-free; the UI store wraps this and mirrors `data` into a signal.
import type { VaultData } from './model';
import { type Slots, type VaultFile, sealVault } from './vault';
import { mergeData, maxTimestamp, purgeTombstones } from './merge';

export class Session {
  /** Increments on every local change that must reach GitHub. */
  editSeq = 0;
  /** Called after every change to `data` or `slots`, local or merged-in. */
  onChange: (() => void) | null = null;
  private maxTs: number;

  constructor(
    readonly vaultId: string,
    readonly dek: CryptoKey,
    public slots: Slots,
    /** Revision of the last copy known to be on GitHub (0 = never pushed). */
    public baseRev: number,
    public data: VaultData,
  ) {
    this.data = purgeTombstones(data, Date.now());
    this.maxTs = maxTimestamp(this.data);
  }

  /** Hybrid logical clock: never goes backwards, always beats every timestamp already seen. */
  now(): number {
    this.maxTs = Math.max(Date.now(), this.maxTs + 1);
    return this.maxTs;
  }

  /** Local edit. `next` must be a new object built immutably from `this.data`. */
  apply(next: VaultData): void {
    this.data = next;
    this.editSeq++;
    this.onChange?.();
  }

  /** Local key-slot change (new passphrase or new recovery key). */
  setSlots(slots: Slots): void {
    this.slots = slots;
    this.editSeq++;
    this.onChange?.();
  }

  /** Fold a remote copy into the live state. Synchronous, so it cannot interleave with edits. */
  mergeIn(remote: { rev: number; slots: Slots; data: VaultData }): { localWon: boolean; remoteWon: boolean } {
    const m = mergeData(this.data, remote.data, Date.now());
    let { localWon, remoteWon } = m;
    if (remote.slots.updatedAt > this.slots.updatedAt) {
      this.slots = remote.slots;
      remoteWon = true;
    } else if (remote.slots.updatedAt < this.slots.updatedAt) {
      localWon = true;
    }
    this.baseRev = Math.max(this.baseRev, remote.rev);
    if (remoteWon) {
      this.data = m.data;
      this.maxTs = Math.max(this.maxTs, maxTimestamp(m.data));
      this.onChange?.();
    }
    return { localWon, remoteWon };
  }

  /** Encrypt the state as it is at the moment of the call (captured before the first await). */
  seal(rev: number): Promise<VaultFile> {
    return sealVault(this.vaultId, rev, this.slots, this.data, this.dek);
  }
}
