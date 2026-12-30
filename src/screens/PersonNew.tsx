// Add person (build spec, section 12.6): capture within seconds of meeting someone.
import { useState } from 'preact/hooks';
import { ValidationError, createInteraction, createPerson } from '../lib/people';
import { fold } from '../lib/search';
import { formatDay, isDateStr } from '../lib/dates';
import { act, people, todayStr } from '../app/store';
import { back, go } from '../app/router';
import { S } from '../ui/strings';
import { Button, DateParts, ModalHeader, TagInput, TextArea, TextField, useScrollToError } from '../ui/components';
import { DiscardDialog, useLeaveGuard } from '../ui/layers';
import { toastBug } from '../ui/errors';
import { seedName } from '../ui/ui-state';

export function PersonNew() {
  const today = todayStr.peek();
  const [name, setName] = useState(() => {
    const seed = seedName.peek();
    seedName.value = '';
    return seed;
  });
  const [how, setHow] = useState('');
  const [metDate, setMetDate] = useState(today);
  const [changing, setChanging] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<ValidationError | null>(null);

  const dirty = name.trim() !== '' || how.trim() !== '' || note.trim() !== '' || tags.length > 0 || metDate !== today;
  const guard = useLeaveGuard(dirty, () => back());
  const body = useScrollToError(error);
  const twin = name.trim() ? people.value.find((p) => fold(p.name) === fold(name)) : undefined;

  function save(thenEdit: boolean) {
    let id = '';
    const shown = name.trim();
    try {
      act((d, ts) => {
        const r = createPerson(d, { name, met: { context: how, date: metDate }, tags, notes: note }, ts);
        id = r.id;
        // A full day also becomes the first history entry, so "last contact" starts on the day you met.
        return isDateStr(metDate) ? createInteraction(r.data, { date: metDate, kind: 'met', people: [id] }, ts).data : r.data;
      }, thenEdit ? undefined : S.newPerson.added(shown));
    } catch (e) {
      if (e instanceof ValidationError) setError(e);
      else toastBug(e);
      return;
    }
    void guard.exit(() => (thenEdit ? go(`#/p/${id}/edit`, true) : back()));
  }

  const err = (field: string) => (error?.field === field ? error.message : null);
  return (
    <div class="screen">
      <ModalHeader title={S.newPerson.title} onCancel={guard.request} onSave={() => save(false)} canSave={name.trim() !== ''} />
      <div class="scroll form" ref={body}>
        <TextField
          label={S.newPerson.name}
          value={name}
          onValue={(v) => { setName(v); setError(null); }}
          error={err('name')}
          autocapitalize="words"
          autocomplete="off"
          enterkeyhint="next"
          data-autofocus=""
          helper={twin && (
            <>
              {S.newPerson.exists(twin.name)}{' '}
              <button type="button" class="inline-link" onClick={() => void guard.exit(() => go(`#/p/${twin.id}`, true))}>{S.generic.open}</button>
            </>
          )}
        />
        <TextArea label={S.newPerson.how} value={how} onValue={setHow} rows={2} placeholder={S.newPerson.howPlaceholder} />
        {changing ? (
          <DateParts label={S.newPerson.metOn} value={metDate} onValue={(v) => { setMetDate(v); setError(null); }} error={err('met.date')} />
        ) : (
          <div class="field">
            <span class="field-label">{S.newPerson.metOn}</span>
            <div class="inline-row">
              <span>{S.newPerson.todayLine(formatDay(today, today))}</span>
              <Button variant="quiet" small onClick={() => setChanging(true)}>{S.generic.change}</Button>
            </div>
          </div>
        )}
        <TagInput label={S.newPerson.tags} value={tags} onValue={setTags} />
        <TextArea label={S.newPerson.note} value={note} onValue={setNote} />
        <Button variant="quiet" block disabled={name.trim() === ''} onClick={() => save(true)}>{S.newPerson.saveMore}</Button>
      </div>
      <DiscardDialog title={S.newPerson.discardTitle} guard={guard} />
    </div>
  );
}
