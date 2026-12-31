// People tab (build spec, section 12.4): search, chips, A to Z sections and the index rail.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ArrowUpDown, Users } from 'lucide-preact';
import type { Person } from '../lib/model';
import { type SortKey, runQuery, sectionLetter } from '../lib/search';
import { haptic } from '../app/platform';
import { lastContact, people, searchIndex, tags, todayStr, tokenExpiresOn, lock } from '../app/store';
import { sortKey } from '../app/prefs';
import { go } from '../app/router';
import { syncView } from '../app/scheduler';
import { applyUpdate, updateReady } from '../app/sw-client';
import { addDays, formatPartialDate } from '../lib/dates';
import { S, SYNC_MESSAGE } from '../ui/strings';
import { secondLine, toggle } from '../ui/format';
import { Banner, Button, Chip, EmptyState, IconButton, LargeTitle, PersonRow, ScreenHeader, SearchField, SyncIndicator, useNav } from '../ui/components';
import { Sheet, SheetRow } from '../ui/layers';
import { favoritesOnly, searchText, seedName, selectedTags } from '../ui/ui-state';

const OWNER_KINDS = ['auth', 'forbidden', 'repo-missing', 'remote-missing', 'remote-invalid', 'vault-mismatch', 'app-outdated'];

/** The one banner under the header of People and Today: the first condition that applies (section 12.11). */
export function TopBanner() {
  if (updateReady.value) {
    return <Banner text={S.sync.bannerUpdate} action={S.sync.reload} onAction={() => void lock().then(applyUpdate)} />;
  }
  const v = syncView.value;
  if (v.status === 'error' && v.error && v.error !== 'offline' && OWNER_KINDS.includes(v.error)) {
    return <Banner error text={SYNC_MESSAGE[v.error].title} action={S.sync.fix} onAction={() => go('#/settings/sync')} />;
  }
  const exp = tokenExpiresOn.value;
  if (exp && exp <= addDays(todayStr.value, 14)) {
    return <Banner text={S.sync.bannerToken(formatPartialDate(exp))} action={S.sync.replace} onAction={() => go('#/settings/sync')} />;
  }
  return null;
}

export const searchInput: { current: HTMLInputElement | null } = { current: null };

type Row = { letter: string } | { person: Person };

export function People() {
  const [sheet, setSheet] = useState<'sort' | 'tags' | null>(null);
  const [bubble, setBubble] = useState<{ letter: string; y: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const lastLetter = useRef('');
  const nav = useNav();

  const text = searchText.value;
  const chosen = selectedTags.value;
  const fav = favoritesOnly.value;
  const sort = sortKey.value;
  const total = people.value.length;
  const index = searchIndex.value;
  const contact = lastContact.value;
  const today = todayStr.value;

  const results = useMemo(
    () => runQuery(index, { text, tags: chosen, favorites: fav, sort }, contact),
    [index, text, chosen, fav, sort, contact],
  );
  const sectioned = sort === 'name' && text.trim() === '';
  const { rows, letters } = useMemo(() => {
    const out: Row[] = [];
    const seen: string[] = [];
    let current = '';
    for (const p of results) {
      if (sectioned) {
        const l = sectionLetter(p.name);
        if (l !== current) {
          current = l;
          seen.push(l);
          out.push({ letter: l });
        }
      }
      out.push({ person: p });
    }
    return { rows: out, letters: seen };
  }, [results, sectioned]);

  const open = useCallback((id: string) => go(`#/p/${id}`), []);

  // The search field and chips stick under the header. The letters stick under them, and the index rail starts
  // below them, so both need to know how tall they are and where they sit. Written to the DOM, not to state.
  const hasList = total > 0;
  useLayoutEffect(() => {
    const el = nav.current;
    const bar = tools.current;
    const sc = scroller.current;
    if (!el || !bar || !sc) return;
    let frame = 0;
    let top = '';
    const place = () => {
      frame = 0;
      const next = `${Math.round(bar.getBoundingClientRect().bottom - sc.getBoundingClientRect().top)}px`;
      if (next !== top) el.style.setProperty('--rail-top', (top = next));
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    const size = () => {
      el.style.setProperty('--tools-h', `${bar.offsetHeight}px`);
      queue();
    };
    const ro = new ResizeObserver(size);
    ro.observe(bar);
    ro.observe(sc);
    size();
    place();
    sc.addEventListener('scroll', queue, { passive: true });
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      sc.removeEventListener('scroll', queue);
    };
  }, [hasList]);

  const jump = (clientY: number, rail: HTMLElement) => {
    const box = rail.getBoundingClientRect();
    const i = Math.max(0, Math.min(letters.length - 1, Math.floor(((clientY - box.top) / box.height) * letters.length)));
    const letter = letters[i];
    if (!letter) return;
    const wrap = rail.parentElement!.getBoundingClientRect();
    setBubble({ letter, y: Math.max(0, Math.min(wrap.height - 56, clientY - wrap.top - 28)) });
    if (letter === lastLetter.current) return;
    lastLetter.current = letter;
    haptic();
    const sc = scroller.current;
    const bar = tools.current;
    const target = sc?.querySelector<HTMLElement>(`[data-letter="${letter}"]`);
    const first = target?.nextElementSibling;
    if (!sc || !bar || !target || !first) return;
    // A letter that is stuck reports where it is stuck, so measure from the row after it.
    // It should land right under the stuck search field and chips.
    const stuckAt = sc.getBoundingClientRect().top + (nav.current?.querySelector('.screen-header')?.clientHeight ?? 0) + bar.offsetHeight;
    sc.scrollTop += first.getBoundingClientRect().top - target.offsetHeight - stuckAt;
  };

  const topTags = tags.value.slice(0, 12).map(([t]) => t);
  const extraTags = chosen.filter((t) => !topTags.includes(t));
  const sortRow = (key: SortKey, label: string, pick: (then?: () => void) => void) => (
    <SheetRow label={label} checked={sort === key} onClick={() => pick(() => { sortKey.value = key; })} />
  );

  return (
    <div class="screen screen-nav screen-people" ref={nav}>
      <ScreenHeader title={S.people.title} collapse below={<TopBanner />}>
        <SyncIndicator />
        <IconButton icon={ArrowUpDown} label={S.people.sort} onClick={() => setSheet('sort')} />
      </ScreenHeader>
      {total === 0 ? (
        <div class="scroll">
          <LargeTitle>{S.people.title}</LargeTitle>
          <EmptyState icon={Users} title={S.people.emptyTitle} text={S.people.emptyText}>
            <Button onClick={() => go('#/new')}>{S.people.emptyButton}</Button>
            <Button variant="quiet" onClick={() => go('#/import')}>{S.people.emptyImport}</Button>
          </EmptyState>
        </div>
      ) : (
        <>
          <div class="scroll-wrap">
            <div class="scroll people-scroll" ref={scroller}>
              <LargeTitle>{S.people.title}</LargeTitle>
              <div class="people-tools" ref={tools}>
                <SearchField value={text} onValue={(v) => { searchText.value = v; }} placeholder={S.people.searchPlaceholder(total)} inputRef={searchInput} />
                <div class="chip-row" role="group" aria-label={S.people.allTags}>
                  <Chip label={S.people.favourites} selected={fav} onClick={() => { favoritesOnly.value = !fav; }} />
                  {[...topTags, ...extraTags].map((t) => (
                    <Chip key={t} label={t} selected={chosen.includes(t)} onClick={() => { selectedTags.value = toggle(chosen, t); }} />
                  ))}
                  {tags.value.length > 12 && <Chip label={S.people.more} onClick={() => setSheet('tags')} />}
                </div>
              </div>
              {results.length === 0 ? (
                <EmptyState icon={Users} title={S.people.noMatchTitle} text={text.trim() ? S.people.noMatchText(text.trim()) : undefined}>
                  {text.trim() && (
                    <Button onClick={() => { seedName.value = text.trim(); go('#/new'); }}>{S.people.noMatchAdd(text.trim())}</Button>
                  )}
                </EmptyState>
              ) : (
                <>
                  <ul class={sectioned && results.length >= 30 ? 'rows rows-railed' : 'rows'}>
                    {rows.map((r) => ('letter' in r ? (
                      <li class="letter" key={`#${r.letter}`} data-letter={r.letter} aria-hidden="true">{r.letter}</li>
                    ) : (
                      <PersonRow key={r.person.id} person={r.person} line={secondLine(r.person, sort, contact.get(r.person.id), today)} onOpen={open} />
                    )))}
                  </ul>
                  <p class="list-end">{S.people.count(results.length)}</p>
                </>
              )}
            </div>
            {sectioned && results.length >= 30 && (
              <div
                class="rail"
                role="presentation"
                aria-hidden="true"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  lastLetter.current = '';
                  jump(e.clientY, e.currentTarget);
                }}
                onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) jump(e.clientY, e.currentTarget); }}
                onPointerUp={() => setBubble(null)}
                onPointerCancel={() => setBubble(null)}
              >
                {letters.map((l) => <span key={l} class={l === bubble?.letter ? 'rail-on' : undefined}>{l}</span>)}
              </div>
            )}
            {bubble && <div class="rail-bubble name" aria-hidden="true" style={{ top: `${bubble.y}px` }}>{bubble.letter}</div>}
          </div>
        </>
      )}

      {sheet === 'sort' && (
        <Sheet title={S.people.sort} onClose={() => setSheet(null)}>
          {(pick) => (
            <>
              {sortRow('name', S.people.sortName, pick)}
              {sortRow('added', S.people.sortAdded, pick)}
              {sortRow('contacted', S.people.sortContacted, pick)}
            </>
          )}
        </Sheet>
      )}
      {sheet === 'tags' && (
        <Sheet title={S.people.allTags} tall onClose={() => setSheet(null)}>
          {() => tags.value.map(([t, n]) => (
            <SheetRow key={t} label={t} detail={n} checked={selectedTags.value.includes(t)} onClick={() => { selectedTags.value = toggle(selectedTags.value, t); }} />
          ))}
        </Sheet>
      )}
    </div>
  );
}
