// Export and import. Exports are built in memory and handed to the UI as text.
import { type VaultData, type Person, type Interaction, SCHEMA } from './model';
import { mergeData } from './merge';
import type { Session } from './session';
import { type VaultFile, parseVaultFile, openVault } from './vault';
import { DecryptError } from './crypto';

export const EXPORT_FORMAT = 'connect-export';

/** Readable JSON of everything. The UI must warn that this file is not encrypted. */
export function exportPlain(session: Session): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(), data: session.data }, null, 2);
}

/** The encrypted vault exactly as it is stored on GitHub. Safe to keep anywhere. */
export async function exportEncrypted(session: Session): Promise<string> {
  return JSON.stringify(await session.seal(Math.max(1, session.baseRev)));
}

export class ImportError extends Error {
  constructor(public kind: 'not-connect' | 'other-vault' | 'newer' | 'unreadable') {
    super(`import ${kind}`);
    this.name = 'ImportError';
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const okRec = (r: unknown): boolean =>
  isObj(r) && typeof r.id === 'string' && typeof r.createdAt === 'number' && typeof r.updatedAt === 'number';
const okPerson = (r: unknown): r is Person =>
  okRec(r) && typeof (r as Person).name === 'string' && Array.isArray((r as Person).tags) && Array.isArray((r as Person).contacts) && Array.isArray((r as Person).links);
const okInteraction = (r: unknown): r is Interaction =>
  okRec(r) && typeof (r as Interaction).date === 'string' && typeof (r as Interaction).kind === 'string' && Array.isArray((r as Interaction).people);

function sanitize(d: unknown): VaultData {
  if (!isObj(d) || !isObj(d.people) || !isObj(d.interactions)) throw new ImportError('unreadable');
  if (typeof d.schema === 'number' && d.schema > SCHEMA) throw new ImportError('newer');
  const people: VaultData['people'] = {};
  const interactions: VaultData['interactions'] = {};
  for (const [id, r] of Object.entries(d.people)) if (okPerson(r) && r.id === id) people[id] = r;
  for (const [id, r] of Object.entries(d.interactions)) if (okInteraction(r) && r.id === id) interactions[id] = r;
  const settings = isObj(d.settings) && typeof d.settings.updatedAt === 'number' ? (d.settings as VaultData['settings']) : { updatedAt: 0 };
  return { schema: SCHEMA, people, interactions, settings };
}

/**
 * Merge a Connect file into the open vault: either a plain export or an encrypted backup of this same vault.
 * Records merge by id with the usual newest-wins rule, so importing the same file twice changes nothing.
 * Returns how many people and history entries were added or updated.
 */
export async function importConnectFile(session: Session, text: string): Promise<{ changed: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportError('not-connect');
  }
  let incoming: VaultData;
  if (isObj(parsed) && parsed.format === EXPORT_FORMAT) {
    incoming = sanitize(parsed.data);
  } else if (isObj(parsed) && parsed.format === 'connect-vault') {
    let file: VaultFile;
    try {
      file = parseVaultFile(text);
    } catch (e) {
      throw new ImportError((e as { kind?: string }).kind === 'newer' ? 'newer' : 'unreadable');
    }
    if (file.vaultId !== session.vaultId) throw new ImportError('other-vault');
    try {
      incoming = await openVault(file, session.dek);
    } catch (e) {
      throw new ImportError(e instanceof DecryptError ? 'unreadable' : 'newer');
    }
  } else {
    throw new ImportError('not-connect');
  }
  const before = session.data;
  const m = mergeData(before, incoming, Date.now());
  if (!m.remoteWon) return { changed: 0 };
  let changed = 0;
  for (const [id, r] of Object.entries(m.data.people)) if (before.people[id] !== r) changed++;
  for (const [id, r] of Object.entries(m.data.interactions)) if (before.interactions[id] !== r) changed++;
  session.apply(m.data); // a local edit: it must be pushed
  return { changed };
}
