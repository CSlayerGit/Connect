// Searchable people picker and the small choice sheets shared by the person screen and the forms.
import { useMemo, useRef, useState } from 'preact/hooks';
import { LINK_KINDS, type LinkKind, type Person } from '../lib/model';
import { CADENCES } from '../lib/people';
import { runQuery } from '../lib/search';
import { lastContact, searchIndex } from '../app/store';
import { CADENCE_LABEL, LINK_KIND_LABEL, S } from '../ui/strings';
import { workLine } from '../ui/format';
import { Icon, Monogram, SearchField, cx } from '../ui/components';
import { Sheet, SheetRow } from '../ui/layers';
import { Check } from 'lucide-preact';

/** Pick one person (the sheet closes), or tick several (`selected` and `onToggle`; the sheet closes with Done). */
export function PersonPicker({ title, exclude = [], selected, onPick, onToggle, onClose }: {
  title: string;
  exclude?: string[];
  selected?: string[];
  onPick?: (p: Person) => void;
  onToggle?: (p: Person) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const index = searchIndex.value;
  const results = useMemo(
    () => runQuery(index, { text, tags: [], favorites: false, sort: 'name' }, lastContact.value).filter((p) => !exclude.includes(p.id)).slice(0, 200),
    [index, text],
  );
  return (
    <Sheet
      title={title}
      tall
      closeLabel={onToggle ? S.entry.done : S.generic.cancel}
      onClose={onClose}
      top={<SearchField value={text} onValue={setText} placeholder={S.people.searchPlaceholder(index.length)} autofocus />}
    >
      {(pick) => results.map((p) => {
        const on = selected?.includes(p.id);
        return (
          <button
            type="button"
            key={p.id}
            class={cx('sheet-row picker-row')}
            aria-pressed={onToggle ? !!on : undefined}
            onClick={() => (onToggle ? onToggle(p) : pick(() => onPick?.(p)))}
          >
            <Monogram person={p} />
            <span class="picker-text">
              <span class="picker-name name">{p.name}</span>
              {workLine(p) && <span class="picker-line">{workLine(p)}</span>}
            </span>
            {on && <Icon icon={Check} size={20} class="sheet-row-check" />}
          </button>
        );
      })}
    </Sheet>
  );
}

export function CadenceSheet({ value, onPick, onClose }: { value: number | undefined; onPick: (days: number | undefined) => void; onClose: () => void }) {
  return (
    <Sheet title={S.person.stay} onClose={onClose}>
      {(pick) => (
        <>
          {CADENCES.map((c) => (
            <SheetRow key={c} label={CADENCE_LABEL[c]!} checked={value === c} onClick={() => pick(() => onPick(c))} />
          ))}
          <SheetRow label={S.person.off} checked={value === undefined} onClick={() => pick(() => onPick(undefined))} />
        </>
      )}
    </Sheet>
  );
}

/** "Add connection": choose a kind, then a person. */
export function ConnectionFlow({ selfId, onAdd, onClose }: { selfId: string; onAdd: (to: string, kind: LinkKind) => void; onClose: () => void }) {
  const [kind, setKind] = useState<LinkKind | null>(null);
  const chose = useRef(false);
  if (!kind) {
    // Choosing a kind closes this sheet first (so Back stays in step), then opens the picker.
    return (
      <Sheet title={S.person.pickKind} onClose={() => { if (!chose.current) onClose(); }}>
        {(pick) => LINK_KINDS.map((k) => (
          <SheetRow key={k} label={LINK_KIND_LABEL[k]} onClick={() => { chose.current = true; pick(() => setKind(k)); }} />
        ))}
      </Sheet>
    );
  }
  return <PersonPicker title={S.person.pickPerson} exclude={[selfId]} onPick={(p) => onAdd(p.id, kind)} onClose={onClose} />;
}
