// Today tab (build spec, section 12.10): who to reach out to, birthdays, recent additions.
import { useCallback } from 'preact/hooks';
import { Check, Sun } from 'lucide-preact';
import { addDays, dateOf, formatLongDay, relativeDay } from '../lib/dates';
import { birthdays, due, people, todayStr } from '../app/store';
import { go } from '../app/router';
import { S } from '../ui/strings';
import { birthdayLine, dueText } from '../ui/format';
import { EmptyState, IconButton, LargeTitle, PersonRow, ScreenHeader, Section, useNav } from '../ui/components';
import { TopBanner } from './People';

export function Today() {
  const today = todayStr.value;
  const dueItems = due.value;
  const bdays = birthdays.value;
  const cutoff = addDays(today, -30);
  const recent = people.value
    .filter((p) => dateOf(p.createdAt) >= cutoff)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 5);
  const open = useCallback((id: string) => go(`#/p/${id}`), []);
  const empty = dueItems.length === 0 && bdays.length === 0 && recent.length === 0;
  const nav = useNav();

  return (
    <div class="screen screen-nav" ref={nav}>
      <ScreenHeader title={S.today.title} collapse below={<TopBanner />} />
      <div class="scroll">
        <LargeTitle>{S.today.title}</LargeTitle>
        <p class="today-date">{formatLongDay(today)}</p>
        {empty && <EmptyState icon={Sun} title={S.today.emptyTitle} text={S.today.emptyText} />}
        {dueItems.length > 0 && (
          <Section label={S.today.reach} class="section-flush">
            <ul class="rows">
              {dueItems.map((item) => (
                <PersonRow
                  key={item.person.id}
                  person={item.person}
                  alert={dueText(item)}
                  line={item.lastContact ? S.people.lastContact(relativeDay(item.lastContact, today)) : S.people.noContact}
                  onOpen={open}
                  trailing={<IconButton icon={Check} label={S.today.logFor(item.person.name)} onClick={() => go(`#/entry/new?p=${item.person.id}`)} />}
                />
              ))}
            </ul>
          </Section>
        )}
        {bdays.length > 0 && (
          <Section label={S.today.birthdays} class="section-flush">
            <ul class="rows">
              {bdays.map((b) => <PersonRow key={b.person.id} person={b.person} line={birthdayLine(b, today)} onOpen={open} />)}
            </ul>
          </Section>
        )}
        {recent.length > 0 && (
          <Section label={S.today.recent} class="section-flush">
            <ul class="rows">
              {recent.map((p) => <PersonRow key={p.id} person={p} line={S.people.added(relativeDay(dateOf(p.createdAt), today))} onOpen={open} />)}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}
