// Sync engine: keeps the device copy and the GitHub copy of the vault converged.
// It owns two jobs: flush() writes the current state to the device, sync() reconciles with GitHub.
import { type GitHubClient, GitHubError } from './github';
import type { Session } from './session';
import { type VaultFile, VaultFormatError, parseVaultFile, openVault } from './vault';
import type { VaultData } from './model';

export type SyncErrorKind =
  | 'offline' // no network; retry automatically
  | 'auth' // token rejected; owner must paste a new token
  | 'forbidden' // token lacks Contents read/write on the repo
  | 'repo-missing' // repository not found or not visible to the token
  | 'rate-limit' // retry after retryAfterSec
  | 'server' // GitHub 5xx; retry with backoff
  | 'remote-missing' // vault.json disappeared from a repo that used to have it
  | 'remote-invalid' // vault.json is not a readable Connect vault for this key
  | 'vault-mismatch' // vault.json belongs to a different vault
  | 'app-outdated' // vault.json was written by a newer app version
  | 'conflict' // kept losing the race after MAX_ATTEMPTS
  | 'unexpected';

export class SyncError extends Error {
  constructor(public kind: SyncErrorKind, public retryAfterSec = 0) {
    super(`sync ${kind}`);
    this.name = 'SyncError';
  }
}

/** The single IndexedDB value that holds the device copy. Written atomically by flush(). */
export interface LocalRecord {
  file: VaultFile;
  dirty: boolean; // true = holds changes GitHub does not have
  remoteSha: string | null; // blob sha of the GitHub version already merged into `file`
  etag: string | null; // ETag that goes with remoteSha, if known
  lastSyncAt: number | null;
}

export interface SyncDeps {
  gh: GitHubClient;
  session: Session;
  record: Pick<LocalRecord, 'dirty' | 'remoteSha' | 'etag' | 'lastSyncAt'>;
  save: (rec: LocalRecord) => Promise<void>;
}

export type SyncOutcome = 'clean' | 'pulled' | 'pushed' | 'merged';

const MAX_ATTEMPTS = 4;

function toSyncError(e: unknown): SyncError {
  if (e instanceof SyncError) return e;
  if (e instanceof GitHubError) {
    switch (e.kind) {
      case 'network': return new SyncError('offline');
      case 'auth': return new SyncError('auth');
      case 'forbidden': return new SyncError('forbidden');
      case 'not-found': return new SyncError('repo-missing');
      case 'rate-limit': return new SyncError('rate-limit', e.retryAfterSec);
      case 'server': return new SyncError('server');
      case 'conflict': return new SyncError('conflict');
      default: return new SyncError('unexpected');
    }
  }
  return new SyncError('unexpected');
}

export class SyncEngine {
  private meta: { remoteSha: string | null; etag: string | null; lastSyncAt: number | null };
  /** session.editSeq value that GitHub is known to hold; -1 = unknown, treat as dirty. */
  private pushedSeq: number;
  private flushing: Promise<void> | null = null;
  private flushAgain = false;
  private syncing: Promise<SyncOutcome> | null = null;
  private disposed = false;

  constructor(private deps: SyncDeps) {
    const r = deps.record;
    this.meta = { remoteSha: r.remoteSha, etag: r.etag, lastSyncAt: r.lastSyncAt };
    this.pushedSeq = r.dirty ? -1 : deps.session.editSeq;
  }

  /**
   * Retire this engine: from now on it never writes the device copy and never starts a sync.
   * Used when a newer session takes over, so two sessions cannot both write IndexedDB.
   */
  dispose(): void {
    this.disposed = true;
  }

  /** Swap the GitHub client after the owner replaces the access token. */
  setClient(gh: GitHubClient): void {
    this.deps = { ...this.deps, gh };
  }

  get dirty(): boolean {
    return this.deps.session.editSeq !== this.pushedSeq;
  }

  get lastSyncAt(): number | null {
    return this.meta.lastSyncAt;
  }

  /** Persist the current state to the device. Call after every change. Calls coalesce. */
  flush(): Promise<void> {
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      try {
        do {
          this.flushAgain = false;
          const { session } = this.deps;
          const dirty = this.dirty;
          const file = await session.seal(Math.max(1, session.baseRev + (dirty ? 1 : 0)));
          if (this.disposed) return;
          await this.deps.save({ file, dirty, ...this.meta });
        } while (this.flushAgain);
      } finally {
        this.flushing = null;
      }
    })();
    return this.flushing;
  }

  /** Reconcile with GitHub. Single-flight: concurrent callers share one run. Rejects with SyncError. */
  sync(opts: { overwriteRemote?: boolean } = {}): Promise<SyncOutcome> {
    if (this.syncing) return this.syncing;
    if (this.disposed) return Promise.resolve('clean');
    this.syncing = (async () => {
      try {
        let outcome = await this.runOnce(opts);
        // Edits made while a push was in flight: go again (bounded).
        for (let i = 0; i < 5 && this.dirty; i++) outcome = await this.runOnce({});
        return outcome;
      } catch (e) {
        throw toSyncError(e);
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  private async runOnce(opts: { overwriteRemote?: boolean }): Promise<SyncOutcome> {
    const { gh, session } = this.deps;
    let forceFull = false;
    let pulled = false;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const res = await gh.getFile(!forceFull && this.meta.remoteSha ? this.meta.etag : null);
      let baseSha: string | null;

      if (res.status === 'missing') {
        if (this.meta.remoteSha !== null && !opts.overwriteRemote) {
          await gh.getRepo(); // throws not-found -> 'repo-missing' when the repo itself is gone
          throw new SyncError('remote-missing');
        }
        this.meta.remoteSha = null;
        this.meta.etag = null;
        this.pushedSeq = -1;
        baseSha = null;
      } else if (res.status === 'unchanged' || res.sha === this.meta.remoteSha) {
        if (res.status === 'ok') this.meta.etag = res.etag;
        baseSha = this.meta.remoteSha;
      } else if (opts.overwriteRemote) {
        // Owner chose "replace the GitHub copy with this device's copy".
        try {
          session.baseRev = Math.max(session.baseRev, parseVaultFile(res.text).rev);
        } catch { /* unreadable remote: keep our own revision counter */ }
        this.meta.remoteSha = res.sha;
        this.meta.etag = res.etag;
        this.pushedSeq = -1;
        baseSha = res.sha;
      } else {
        let remoteFile: VaultFile;
        let remoteData: VaultData;
        try {
          remoteFile = parseVaultFile(res.text);
          if (remoteFile.vaultId !== session.vaultId) throw new SyncError('vault-mismatch');
          remoteData = await openVault(remoteFile, session.dek);
        } catch (e) {
          if (e instanceof SyncError) throw e;
          if (e instanceof VaultFormatError && e.kind === 'newer') throw new SyncError('app-outdated');
          throw new SyncError('remote-invalid'); // bad JSON, bad shape, or DecryptError
        }
        // Synchronous from here to the end of the block: no edit can slip in between.
        const m = session.mergeIn({ rev: remoteFile.rev, slots: remoteFile.slots, data: remoteData });
        this.meta.remoteSha = res.sha;
        this.meta.etag = res.etag;
        this.pushedSeq = m.localWon ? -1 : session.editSeq;
        baseSha = res.sha;
        pulled = pulled || m.remoteWon;
        void this.flush(); // persist the merged state even if the push below fails
      }

      if (!this.dirty) {
        this.meta.lastSyncAt = Date.now();
        await this.flush();
        return pulled ? 'pulled' : 'clean';
      }

      const seq = session.editSeq;
      const rev = session.baseRev + 1;
      const file = await session.seal(rev);
      let put: { sha: string };
      try {
        put = await gh.putFile(JSON.stringify(file), baseSha, `Connect: rev ${rev}`);
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'conflict') {
          forceFull = true; // someone pushed between our GET and PUT: fetch, merge, try again
          continue;
        }
        throw e;
      }
      session.baseRev = rev;
      this.pushedSeq = seq;
      this.meta.remoteSha = put.sha;
      this.meta.etag = null; // learned on the next GET
      this.meta.lastSyncAt = Date.now();
      await this.flush();
      return pulled ? 'merged' : 'pushed';
    }
    throw new SyncError('conflict');
  }
}
