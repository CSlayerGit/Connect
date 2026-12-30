// Edit person (build spec, section 12.8). The form state starts as a copy of the person.
import { useState } from 'preact/hooks';
import { Plus, X } from 'lucide-preact';
import { CONTACT_KINDS, type ContactKind, type ContactMethod, type LinkKind } from '../lib/model';
import { CADENCES, LIMITS, type PersonDraft, ValidationError, updatePerson } from '../lib/people';
import { act, data, showToast } from '../app/store';
import { back } from '../app/router';
import { CADENCE_LABEL, CONTACT_KIND_LABEL, LINK_KIND_LABEL, S } from '../ui/strings';
import { toDraft } from '../ui/format';
import {
  Button, DateParts, IconButton, ModalHeader, Monogram, Section, SelectField, TagInput, TextArea, TextField, useScrollToError,
} from '../ui/components';
import { DiscardDialog, useLeaveGuard, useLeaving } from '../ui/layers';
import { toastBug } from '../ui/errors';
import { closingPerson, underPerson } from '../ui/ui-state';
import { Gone, DeletePersonDialog } from './Person';
import { ConnectionFlow } from './pickers';

const KIND_OPTIONS = CONTACT_KINDS.map((k) => ({ value: k, label: CONTACT_KIND_LABEL[k] }));

function valueInputProps(kind: ContactKind) {
  if (kind === 'phone' || kind === 'whatsapp') return { type: 'tel', autocomplete: 'off' } as const;
  if (kind === 'email') return { type: 'email', autocapitalize: 'off', autocomplete: 'off' } as const;
  if (kind === 'address') return { type: 'text', autocomplete: 'off' } as const;
  return { type: 'text', inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', spellcheck: false, autocomplete: 'off' } as const;
}

export function PersonEdit({ id }: { id: string }) {
  const leaving = useLeaving();
  const person = data.value.people[id];
  const alive = !!person && person.deletedAt === undefined;
  const [initial] = useState<PersonDraft | null>(() => (alive ? toDraft(person) : null));
  const [draft, setDraft] = useState<PersonDraft | null>(initial);
  const [error, setError] = useState<ValidationError | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(initial);
  const guard = useLeaveGuard(dirty, () => back());
  const body = useScrollToError(error);

  if (!draft || (!alive && !leaving && closingPerson.value !== id)) return <Gone />;

  const set = (patch: Partial<PersonDraft>) => {
    setDraft({ ...draft, ...patch });
    setError(null);
  };
  const setMet = (patch: NonNullable<PersonDraft['met']>) => set({ met: { ...draft.met, ...patch } });
  const contacts = draft.contacts ?? [];
  const setContact = (i: number, patch: Partial<ContactMethod>) => set({ contacts: contacts.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const links = draft.links ?? [];
  const err = (field: string) => (error?.field === field ? error.message : null);

  function save() {
    try {
      act((d, ts) => updatePerson(d, id, draft!, ts));
    } catch (e) {
      if (e instanceof ValidationError) setError(e);
      else toastBug(e);
      return;
    }
    void guard.exit(() => {
      back(`#/p/${id}`);
      showToast({ text: S.generic.saved });
    });
  }

  const cadenceValues = [...new Set([...(draft.cadenceDays ? [draft.cadenceDays] : []), ...CADENCES])].sort((a, b) => a - b);
  const cadenceOptions = [{ value: '', label: S.person.off }, ...cadenceValues.map((c) => ({ value: String(c), label: CADENCE_LABEL[c] ?? String(c) }))];

  return (
    <div class="screen">
      <ModalHeader title={S.edit.title} onCancel={guard.request} onSave={save} canSave={dirty} />
      <div class="scroll form" ref={body}>
        {err('id') && <p class="form-error" role="status">{err('id')}</p>}
        <Section label={S.edit.gName}>
          <TextField label={S.edit.name} value={draft.name} onValue={(v) => set({ name: v })} error={err('name')} maxLength={LIMITS.name} autocapitalize="words" autocomplete="off" data-autofocus="" />
          <TextField label={S.edit.nickname} value={draft.nickname ?? ''} onValue={(v) => set({ nickname: v })} maxLength={LIMITS.short} autocomplete="off" />
        </Section>
        <Section label={S.edit.gWork}>
          <TextField label={S.edit.company} value={draft.company ?? ''} onValue={(v) => set({ company: v })} maxLength={LIMITS.short} autocomplete="off" />
          <TextField label={S.edit.role} value={draft.role ?? ''} onValue={(v) => set({ role: v })} maxLength={LIMITS.short} autocomplete="off" />
        </Section>
        <Section label={S.edit.gPlace}>
          <TextField label={S.edit.location} value={draft.location ?? ''} onValue={(v) => set({ location: v })} maxLength={LIMITS.short} autocomplete="off" />
        </Section>
        <Section label={S.edit.gMet}>
          <DateParts label={S.edit.when} value={draft.met?.date ?? ''} onValue={(v) => setMet({ date: v })} error={err('met.date')} />
          <TextField label={S.edit.where} value={draft.met?.place ?? ''} onValue={(v) => setMet({ place: v })} maxLength={LIMITS.place} autocomplete="off" />
          <TextArea label={S.edit.story} value={draft.met?.context ?? ''} onValue={(v) => setMet({ context: v })} maxLength={LIMITS.context} />
        </Section>
        <Section label={S.edit.gContact}>
          {contacts.map((c, i) => (
            <div class="contact-edit" key={i}>
              <div class="contact-edit-top">
                <SelectField label={S.edit.kind} hideLabel value={c.kind} options={KIND_OPTIONS} onValue={(k) => setContact(i, { kind: k })} />
                <IconButton icon={X} label={S.edit.removeContact} onClick={() => set({ contacts: contacts.filter((_, j) => j !== i) })} />
              </div>
              <TextField label={CONTACT_KIND_LABEL[c.kind]} hideLabel placeholder={CONTACT_KIND_LABEL[c.kind]} value={c.value} onValue={(v) => setContact(i, { value: v })} maxLength={LIMITS.contactValue} {...valueInputProps(c.kind)} />
              <TextField label={S.edit.label} hideLabel placeholder={S.edit.labelOptional} value={c.label ?? ''} onValue={(v) => setContact(i, { label: v })} maxLength={LIMITS.label} autocomplete="off" />
            </div>
          ))}
          {contacts.length < LIMITS.contacts && (
            <Button variant="secondary" small icon={Plus} class="btn-start" onClick={() => set({ contacts: [...contacts, { kind: 'phone', value: '', label: '' }] })}>
              {S.edit.addContact}
            </Button>
          )}
        </Section>
        <Section label={S.edit.gTags}>
          <TagInput label={S.edit.gTags} hideLabel value={draft.tags ?? []} onValue={(tags) => set({ tags })} />
        </Section>
        <Section label={S.edit.gBirthday}>
          <DateParts label={S.edit.gBirthday} hideLabel birthday value={draft.birthday ?? ''} onValue={(v) => set({ birthday: v })} error={err('birthday')} />
        </Section>
        <Section label={S.edit.gStay}>
          <SelectField
            label={S.edit.gStay}
            hideLabel
            value={draft.cadenceDays ? String(draft.cadenceDays) : ''}
            options={cadenceOptions}
            onValue={(v) => set({ cadenceDays: v ? Number(v) : undefined })}
          />
        </Section>
        <Section label={S.edit.gNotes}>
          <TextArea label={S.edit.gNotes} hideLabel value={draft.notes ?? ''} onValue={(v) => set({ notes: v })} maxLength={LIMITS.notes} />
        </Section>
        <Section label={S.edit.gConnections}>
          {links.length > 0 && (
            <ul class="rows rows-inset">
              {links.map((l, i) => {
                const other = data.value.people[l.to];
                if (!other || other.deletedAt !== undefined) return null;
                return (
                  <li class="link-edit" key={`${l.to}:${l.kind}`}>
                    <Monogram person={other} />
                    <span class="person-row-text">
                      <span class="person-row-name name">{other.name}</span>
                      <span class="person-row-line">{LINK_KIND_LABEL[l.kind] ?? LINK_KIND_LABEL.other}</span>
                    </span>
                    <IconButton icon={X} label={S.edit.removeConnection} onClick={() => set({ links: links.filter((_, j) => j !== i) })} />
                  </li>
                );
              })}
            </ul>
          )}
          <Button variant="secondary" small icon={Plus} class="btn-start" onClick={() => setConnecting(true)}>{S.person.addConnection}</Button>
        </Section>
        <div class="form-end">
          <Button variant="danger" block onClick={() => setDeleting(true)}>{S.person.del}</Button>
        </div>
      </div>

      {connecting && (
        <ConnectionFlow
          selfId={id}
          onClose={() => setConnecting(false)}
          onAdd={(to: string, kind: LinkKind) => {
            if (!links.some((l) => l.to === to && l.kind === kind)) set({ links: [...links, { to, kind }] });
          }}
        />
      )}
      {deleting && alive && (
        <DeletePersonDialog
          person={person}
          onCancel={() => setDeleting(false)}
          onDeleted={() => void guard.exit(() => {
            if (underPerson.peek() === id) {
              // Close the form, then the person screen underneath it.
              addEventListener('popstate', () => back(), { once: true });
            }
            back();
          })}
        />
      )}
      <DiscardDialog title={S.edit.discardTitle} guard={guard} />
    </div>
  );
}
