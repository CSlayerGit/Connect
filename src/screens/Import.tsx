// Import (build spec, section 12.13): a contacts file (.vcf) or a Connect export.
import { useRef, useState } from 'preact/hooks';
import { Upload } from 'lucide-preact';
import { type PersonDraft, createPerson } from '../lib/people';
import { isDuplicate, parseVCards } from '../lib/vcard';
import { ImportError, importConnectFile } from '../lib/transfer';
import { readPickedFile } from '../app/platform';
import { act, changedOutsideAct, people, showToast, vault } from '../app/store';
import { back } from '../app/router';
import { S } from '../ui/strings';
import { looksLikeVCard } from '../ui/format';
import { Button, Checkbox, ModalHeader, TagInput } from '../ui/components';
import { useEscape } from '../ui/layers';
import { reportBug, toastBug } from '../ui/errors';

interface Found {
  draft: PersonDraft;
  duplicate: boolean;
  on: boolean;
}

function importMessage(e: unknown): string {
  if (e instanceof ImportError) {
    switch (e.kind) {
      case 'not-connect': return S.import.notConnect;
      case 'other-vault': return S.import.otherVault;
      case 'newer': return S.import.newer;
      default: return S.import.unreadable;
    }
  }
  if (e instanceof Error && e.message === 'too-large') return S.import.tooLarge;
  reportBug(e);
  return S.generic.error;
}

export function Import() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  useEscape(() => back('#/settings/data'));

  async function chosen(file: File) {
    setBusy(true);
    setError(null);
    setFound(null);
    try {
      const text = await readPickedFile(file);
      if (looksLikeVCard(text)) {
        const drafts = parseVCards(text);
        if (drafts.length === 0) {
          setError(S.import.none);
          return;
        }
        const existing = people.peek();
        setFound(drafts.map((draft) => {
          const duplicate = isDuplicate(draft, existing);
          return { draft, duplicate, on: !duplicate };
        }));
      } else {
        const { changed } = await importConnectFile(vault().session, text);
        changedOutsideAct();
        showToast({ text: changed > 0 ? S.import.changes(changed) : S.import.nothing });
        if (changed > 0) back('#/settings/data');
      }
    } catch (e) {
      setError(importMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const picked = found?.filter((f) => f.on) ?? [];
  const allOn = !!found && picked.length === found.length;

  function run() {
    const k = picked.length;
    try {
      act((d, ts) => {
        let out = d;
        for (const f of picked) {
          out = createPerson(out, { ...f.draft, tags: [...(f.draft.tags ?? []), ...tags] }, ts).data;
        }
        return out;
      }, S.import.done(k));
    } catch (e) {
      toastBug(e);
      return;
    }
    back('#/settings/data');
  }

  return (
    <div class="screen">
      <ModalHeader title={S.import.title} onCancel={() => back('#/settings/data')} />
      <div class="scroll form">
        <input
          ref={input}
          class="visually-hidden"
          type="file"
          accept=".vcf,.json,text/vcard,application/json"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (f) void chosen(f);
          }}
        />
        <Button variant={found ? 'secondary' : 'primary'} icon={Upload} busy={busy} onClick={() => input.current?.click()} data-autofocus="">{S.import.choose}</Button>
        <p class="field-msg">{S.import.help}</p>
        {error && <p class="form-error" role="status">{error}</p>}

        {found && (
          <>
            <p role="status">{S.import.summary(found.length, found.filter((f) => f.duplicate).length)}</p>
            <Checkbox label={S.import.selectAll} checked={allOn} onChange={(on) => setFound(found.map((f) => ({ ...f, on })))} />
            <ul class="rows rows-inset">
              {found.map((f, i) => {
                const first = f.draft.contacts?.find((c) => c.kind === 'phone' || c.kind === 'email');
                return (
                  <li key={i}>
                    <Checkbox
                      label={f.draft.name}
                      caption={(first || f.duplicate) && (
                        <>
                          {first && <span class="caption-line">{first.value}</span>}
                          {f.duplicate && <span class="caption-line">{S.import.already}</span>}
                        </>
                      )}
                      checked={f.on}
                      onChange={(on) => setFound(found.map((x, j) => (j === i ? { ...x, on } : x)))}
                    />
                  </li>
                );
              })}
            </ul>
            <TagInput label={S.import.tagAll} value={tags} onValue={setTags} />
            <Button block disabled={picked.length === 0} onClick={run}>{S.import.go(picked.length)}</Button>
          </>
        )}
      </div>
    </div>
  );
}
