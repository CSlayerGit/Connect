// History entry form (build spec, section 12.9): new (#/entry/new?p=<id>) and edit (#/entry/<id>).
import { useState } from 'preact/hooks';
import { Plus } from 'lucide-preact';
import { INTERACTION_KINDS, type InteractionKind } from '../lib/model';
import { type InteractionDraft, ValidationError, createInteraction, deleteInteraction, updateInteraction } from '../lib/people';
import { act, data, showToast, todayStr } from '../app/store';
import { back } from '../app/router';
import { HISTORY_KIND_LABEL, S } from '../ui/strings';
import { toggle } from '../ui/format';
import { Button, Chip, ModalHeader, TextArea, TextField, useScrollToError } from '../ui/components';
import { DiscardDialog, useLeaveGuard, useLeaving } from '../ui/layers';
import { toastBug } from '../ui/errors';
import { Gone } from './Person';
import { PersonPicker } from './pickers';

export function Entry({ id, personId }: { id?: string; personId?: string | null }) {
  const leaving = useLeaving();
  const existing = id ? data.value.interactions[id] : undefined;
  const alive = !id || (!!existing && existing.deletedAt === undefined);
  const [initial] = useState<InteractionDraft>(() =>
    existing && alive
      ? { date: existing.date, kind: existing.kind, people: [...existing.people], note: existing.note ?? '' }
      : { date: todayStr.peek(), kind: 'met', people: personId && data.peek().people[personId]?.deletedAt === undefined && data.peek().people[personId] ? [personId] : [], note: '' });
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<ValidationError | null>(null);
  const [picking, setPicking] = useState(false);
  const [closing, setClosing] = useState(false);

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const guard = useLeaveGuard(dirty, () => back());
  const body = useScrollToError(error);

  if (!alive && !leaving && !closing) return <Gone />;

  const set = (patch: Partial<InteractionDraft>) => {
    setDraft({ ...draft, ...patch });
    setError(null);
  };
  const err = (field: string) => (error?.field === field ? error.message : null);
  const chosen = draft.people.map((pid) => data.value.people[pid]).filter((p) => p && p.deletedAt === undefined);

  function save() {
    try {
      if (id) act((d, ts) => updateInteraction(d, id, draft, ts));
      else act((d, ts) => createInteraction(d, draft, ts).data, S.entry.added);
    } catch (e) {
      if (e instanceof ValidationError) setError(e);
      else toastBug(e);
      return;
    }
    void guard.exit(() => {
      back();
      if (id) showToast({ text: S.generic.saved });
    });
  }

  function remove() {
    if (!id) return;
    setClosing(true);
    act((d, ts) => deleteInteraction(d, id, ts), S.entry.deleted); // no dialog: Undo covers it
    void guard.exit(() => back());
  }

  return (
    <div class="screen">
      <ModalHeader
        title={id ? S.entry.editTitle : S.entry.newTitle}
        onCancel={guard.request}
        onSave={save}
        canSave={draft.people.length > 0 && !!draft.date && (id ? dirty : true)}
      />
      <div class="scroll form" ref={body}>
        <div class="field" role="group" aria-label={S.entry.kind}>
          <span class="field-label">{S.entry.kind}</span>
          <div class="chip-row chip-wrap">
            {INTERACTION_KINDS.map((k: InteractionKind) => (
              <Chip key={k} label={HISTORY_KIND_LABEL[k]} selected={draft.kind === k} onClick={() => set({ kind: k })} />
            ))}
          </div>
        </div>
        <TextField label={S.entry.date} type="date" value={draft.date} onValue={(v) => set({ date: v })} error={err('date')} />
        <div class={err('people') ? 'field field-error' : 'field'}>
          <span class="field-label">{S.entry.people}</span>
          <div class="chip-row chip-wrap">
            {chosen.map((p) => (
              <Chip key={p!.id} label={p!.name} removeLabel={S.entry.removePerson(p!.name)} onRemove={() => set({ people: draft.people.filter((x) => x !== p!.id) })} />
            ))}
            <Button variant="secondary" small icon={Plus} onClick={() => setPicking(true)}>{S.entry.addPeople}</Button>
          </div>
          {err('people') && <p class="field-msg field-msg-error" role="status">{err('people')}</p>}
        </div>
        <TextArea label={S.entry.note} value={draft.note ?? ''} onValue={(v) => set({ note: v })} data-autofocus="" />
        {id && (
          <div class="form-end">
            <Button variant="danger" block onClick={remove}>{S.entry.del}</Button>
          </div>
        )}
      </div>
      {picking && (
        <PersonPicker
          title={S.entry.addPeople}
          selected={draft.people}
          onToggle={(p) => set({ people: toggle(draft.people, p.id) })}
          onClose={() => setPicking(false)}
        />
      )}
      <DiscardDialog title={S.edit.discardTitle} guard={guard} />
    </div>
  );
}
