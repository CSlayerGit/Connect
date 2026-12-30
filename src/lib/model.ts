// The plaintext data model. This is what gets gzipped and encrypted into the vault payload.
export type ID = string; // crypto.randomUUID()
export type Timestamp = number; // epoch milliseconds from Session.now() (hybrid logical clock)
export type DateStr = string; // 'YYYY-MM-DD'
export type PartialDate = string; // 'YYYY' | 'YYYY-MM' | 'YYYY-MM-DD'
export type Birthday = string; // 'YYYY-MM-DD' | '--MM-DD'

export const SCHEMA = 1;

export const CONTACT_KINDS = [
  'phone', 'email', 'whatsapp', 'telegram', 'signal', 'linkedin', 'instagram', 'x', 'website', 'address', 'other',
] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const LINK_KINDS = ['introduced-by', 'partner', 'family', 'friend', 'colleague', 'other'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const INTERACTION_KINDS = ['met', 'call', 'message', 'email', 'event', 'other'] as const;
export type InteractionKind = (typeof INTERACTION_KINDS)[number];

export interface Rec {
  id: ID;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deletedAt?: Timestamp; // present = tombstone
}

export interface ContactMethod {
  kind: ContactKind;
  value: string;
  label?: string;
}

export interface PersonLink {
  to: ID;
  kind: LinkKind;
  note?: string;
}

export interface Person extends Rec {
  name: string;
  nickname?: string;
  company?: string;
  role?: string;
  location?: string;
  met?: { date?: PartialDate; place?: string; context?: string };
  tags: string[];
  contacts: ContactMethod[];
  birthday?: Birthday;
  notes?: string;
  links: PersonLink[];
  cadenceDays?: number;
  snoozeUntil?: DateStr;
  favorite?: boolean;
}

export interface Interaction extends Rec {
  date: DateStr;
  kind: InteractionKind;
  people: ID[];
  note?: string;
}

/** Synced settings. One record, last writer wins as a whole. Unknown keys are preserved. */
export interface Settings {
  updatedAt: Timestamp;
  [key: string]: unknown;
}

export interface VaultData {
  schema: number;
  people: Record<ID, Person>;
  interactions: Record<ID, Interaction>;
  settings: Settings;
}

export function emptyData(): VaultData {
  return { schema: SCHEMA, people: {}, interactions: {}, settings: { updatedAt: 0 } };
}

export function personTombstone(p: Person, ts: Timestamp): Person {
  return { id: p.id, createdAt: p.createdAt, updatedAt: ts, deletedAt: ts, name: '', tags: [], contacts: [], links: [] };
}

export function interactionTombstone(i: Interaction, ts: Timestamp): Interaction {
  return { id: i.id, createdAt: i.createdAt, updatedAt: ts, deletedAt: ts, date: i.date, kind: i.kind, people: [] };
}
