// Turns the kit's typed errors into the sentences of section 12. Anything unknown is a bug: one generic line.
import { ServiceError } from '../lib/service';
import { GitHubError } from '../lib/github';
import { SyncError } from '../lib/sync';
import { VaultFormatError } from '../lib/vault';
import { showToast } from '../app/store';
import { S } from './strings';

/** Log a bug without leaking data: the error's name only (section 10.2). */
export function reportBug(e: unknown): void {
  console.error((e as { name?: string } | null)?.name ?? 'Error');
}

/** Message under the connection form: setup step 1 and "Replace access token". */
export function connectionMessage(e: unknown): string {
  if (e instanceof GitHubError) {
    switch (e.kind) {
      case 'auth': return S.conn.auth;
      case 'not-found': return S.conn.notFound;
      case 'forbidden': return S.conn.readonly;
      case 'network': return S.conn.network;
      case 'rate-limit':
      case 'server': return S.conn.busy;
      default: break;
    }
  }
  if (e instanceof ServiceError) {
    if (e.kind === 'repo-public') return S.conn.repoPublic;
    if (e.kind === 'repo-readonly') return S.conn.readonly;
  }
  if (e instanceof VaultFormatError) return e.kind === 'newer' ? S.conn.newer : S.conn.invalid;
  if (e instanceof SyncError) {
    if (e.kind === 'remote-invalid') return S.conn.invalid;
    if (e.kind === 'app-outdated') return S.conn.newer;
    if (e.kind === 'offline') return S.conn.network;
  }
  reportBug(e);
  return S.generic.error;
}

export const isWrongSecret = (e: unknown): boolean => e instanceof ServiceError && e.kind === 'wrong-secret';

export function toastBug(e: unknown): void {
  reportBug(e);
  showToast({ text: S.generic.error, tone: 'error' });
}
