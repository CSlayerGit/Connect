// Person screen (build spec, section 12.7).
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import {
  type LucideIcon, AtSign, Clock, Copy, Ellipsis, Globe, Handshake, Link, Mail, MapPin, MessageCircle, Pencil, Phone, Share2,
  Star, Ticket, Trash2, Users,
} from 'lucide-preact';
import type { ContactKind, ContactMethod, Interaction, InteractionKind, LinkKind, Person as PersonT } from '../lib/model';
import { backlinks, deletePerson, interactionsFor, patchPerson, updatePerson } from '../lib/people';
import { addDays, dateOf, formatBirthday, formatDay, formatPartialDate, relativeDay } from '../lib/dates';
import { toVCard } from '../lib/vcard';
import { contactHref, copyText, saveFile } from '../app/platform';
import { act, birthdays, data, due, lastContact, showToast, todayStr } from '../app/store';
import { back, go } from '../app/router';
import { CADENCE_LABEL, CONTACT_KIND_LABEL, HISTORY_KIND_LABEL, LINK_KIND_LABEL, S } from '../ui/strings';
import { dueText, fileSafe, firstName, metSentence, toDraft, workLine } from '../ui/format';
import { Button, Chip, EmptyState, Icon, IconButton, Monogram, ScreenHeader, Section, cx, useNav } from '../ui/components';
import { Dialog, Sheet, SheetRow, useEscape, useLeaving } from '../ui/layers';
import { toastBug } from '../ui/errors';
import { closingPerson, filterByTag } from '../ui/ui-state';
import { CadenceSheet, ConnectionFlow } from './pickers';

export const CONTACT_ICON: Record<ContactKind, LucideIcon> = {
  phone: Phone, email: Mail, whatsapp: MessageCircle, telegram: MessageCircle, signal: MessageCircle,
  linkedin: AtSign, instagram: AtSign, x: AtSign, website: Globe, address: MapPin, other: Link,
};
export const HISTORY_ICON: Record<InteractionKind, LucideIcon> = {
  met: Handshake, call: Phone, message: MessageCircle, email: Mail, event: Ticket, other: Clock,
};

export function Gone() {
  const nav = useNav();
  return (
    <div class="screen screen-nav" ref={nav}>
      <ScreenHeader onBack={() => back()} />
      <div class="scroll">
        <EmptyState icon={Users} title={S.person.gone}>
          <Button onClick={() => go('#/', true)}>{S.person.goneButton}</Button>
        </EmptyState>
      </div>
    </div>
  );
}

/** Opens a link from an explicit tap only, without a referrer (section 5.5). */
function ExternalRow({ href, children, class: cls }: { href: string | null; children: ComponentChildren; class?: string }) {
  if (!href) return <div class={cls}>{children}</div>;
  const web = /^https?:/i.test(href);
  return <a class={cls} href={href} target={web ? '_blank' : undefined} rel="noopener noreferrer">{children}</a>;
}

function HistoryRow({ entry, selfId, today }: { entry: Interaction; selfId: string; today: string }) {
  const [open, setOpen] = useState(false);
  const others = entry.people.filter((id) => id !== selfId).map((id) => data.value.people[id]?.name).filter(Boolean);
  return (
    <li class="history-row">
      <Icon icon={HISTORY_ICON[entry.kind] ?? Clock} size={22} class="row-icon" />
      <div class="history-text">
        <p class="history-head">{HISTORY_KIND_LABEL[entry.kind] ?? HISTORY_KIND_LABEL.other}, {formatDay(entry.date, today)}</p>
        {others.length > 0 && <p class="quiet-line">{S.person.withNames(others.join(', '))}</p>}
        {entry.note && (
          <button type="button" class={cx('history-note', !open && 'clamp-4')} aria-expanded={open} onClick={() => setOpen(!open)}>{entry.note}</button>
        )}
      </div>
      <IconButton icon={Pencil} label={S.person.editEntry} size={20} onClick={() => go(`#/entry/${entry.id}`)} />
    </li>
  );
}

export function Person({ id }: { id: string }) {
  const leaving = useLeaving();
  const live = data.value.people[id];
  const kept = useRef<PersonT | undefined>(undefined);
  if (live && live.deletedAt === undefined) kept.current = live;
  // While the screen slides away after a delete, keep showing the person rather than "no longer here".
  const p = live && live.deletedAt === undefined ? live : leaving || closingPerson.value === id ? kept.current : undefined;

  const [sheet, setSheet] = useState<'more' | 'cadence' | 'connect' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [starred, setStarred] = useState(false);
  const nav = useNav();
  useEscape(() => back());

  if (!p) return <Gone />;

  const today = todayStr.value;
  const d = data.value;
  const last = lastContact.value.get(id);
  const dueItem = due.value.find((x) => x.person.id === id);
  const bday = birthdays.value.find((x) => x.person.id === id);
  const history = interactionsFor(d, id);
  const incoming = backlinks(d, id);
  const outgoing = p.links.map((l) => ({ link: l, other: d.people[l.to] })).filter((x) => x.other && x.other.deletedAt === undefined);
  const introducer = outgoing.find((x) => x.link.kind === 'introduced-by');
  const firstOf = (kind: ContactKind) => p.contacts.find((c) => c.kind === kind);
  const phone = firstOf('phone');
  const email = firstOf('email');
  const whatsapp = firstOf('whatsapp');
  const quick: { label: string; icon: LucideIcon; href: string }[] = [];
  if (phone) {
    const tel = contactHref(phone)!;
    quick.push({ label: S.person.call, icon: Phone, href: tel });
    quick.push({ label: S.person.message, icon: MessageCircle, href: tel.replace(/^tel:/, 'sms:') });
  }
  if (email) quick.push({ label: S.person.email, icon: Mail, href: contactHref(email)! });
  if (whatsapp) quick.push({ label: S.person.whatsapp, icon: MessageCircle, href: contactHref(whatsapp)! });

  const met = metSentence(p.met);
  const work = workLine(p);
  const addEntry = () => go(`#/entry/new?p=${id}`);
  const copy = (c: ContactMethod) => void copyText(c.value).then((ok) => { if (ok) showToast({ text: S.generic.copied }); });
  const addLink = (to: string, kind: LinkKind) => {
    try {
      act((dd, ts) => updatePerson(dd, id, { ...toDraft(dd.people[id]!), links: [...dd.people[id]!.links, { to, kind }] }, ts));
    } catch (e) {
      toastBug(e);
    }
  };

  return (
    <div class="screen screen-nav" ref={nav}>
      <ScreenHeader title={p.name} collapse onBack={() => back()}>
        <IconButton
          icon={Star}
          label={p.favorite ? S.person.favouriteOff : S.person.favouriteOn}
          class={cx(p.favorite ? 'star-btn-on' : 'star-btn', starred && p.favorite && 'star-pop')}
          aria-pressed={!!p.favorite}
          onClick={() => {
            setStarred(true); // only a star the owner has just tapped pops; one that was already on stays still
            act((dd, ts) => patchPerson(dd, id, { favorite: p.favorite ? undefined : true }, ts));
          }}
        />
        <IconButton icon={Pencil} label={S.person.edit} onClick={() => go(`#/p/${id}/edit`)} />
        <IconButton icon={Ellipsis} label={S.person.more} onClick={() => setSheet('more')} />
      </ScreenHeader>
      <div class="scroll person">
        <div class="identity">
          <Monogram person={p} large />
          <h1 class="person-name name" data-heading data-large-title tabIndex={-1}>{p.name}</h1>
          {work && <p class="identity-line">{work}</p>}
          {p.nickname && <p class="identity-line identity-small">{S.person.knownAs(p.nickname)}</p>}
          {p.location && <p class="identity-line identity-small">{p.location}</p>}
        </div>

        {quick.length > 0 && (
          <div class="quick">
            {quick.slice(0, 4).map((q) => (
              <a key={q.label} class="quick-item" href={q.href} target={/^https?:/.test(q.href) ? '_blank' : undefined} rel="noopener noreferrer">
                <span class="quick-circle"><Icon icon={q.icon} size={22} /></span>
                <span class="quick-label">{q.label}</span>
              </a>
            ))}
          </div>
        )}

        {(met || p.met?.context || introducer) && (
          <Section label={S.person.howMet}>
            {met && <p>{met}</p>}
            {p.met?.context && <p class="prewrap">{p.met.context}</p>}
            {introducer && (
              <p>
                {S.person.introducedBy}{' '}
                <button type="button" class="inline-link" onClick={() => go(`#/p/${introducer.other!.id}`)}>{introducer.other!.name}</button>
              </p>
            )}
          </Section>
        )}

        <Section label={S.person.stay}>
          {p.cadenceDays ? (
            <>
              <div class="inline-row">
                <span>{CADENCE_LABEL[p.cadenceDays] ?? `${p.cadenceDays}`}</span>
                <Button variant="quiet" small onClick={() => setSheet('cadence')}>{S.generic.change}</Button>
              </div>
              <p class="quiet-line">{last ? S.people.lastContact(relativeDay(last, today)) : S.people.noContact}</p>
              {dueItem && <p class="brass">{dueText(dueItem)}</p>}
              <div class="button-row">
                <Button variant="secondary" small onClick={addEntry}>{S.person.addEntry}</Button>
                <Button
                  variant="secondary"
                  small
                  onClick={() => {
                    const until = addDays(today, 7);
                    act((dd, ts) => patchPerson(dd, id, { snoozeUntil: until }, ts), S.person.snoozed(formatDay(until, today)));
                  }}
                >
                  {S.person.snooze}
                </Button>
              </div>
            </>
          ) : (
            <Button variant="quiet" small class="btn-start" onClick={() => setSheet('cadence')}>{S.person.remind}</Button>
          )}
        </Section>

        {p.contacts.length > 0 && (
          <Section label={S.person.contact} class="section-flush">
            <ul class="rows">
              {p.contacts.map((c, i) => (
                <li class="contact-row" key={i}>
                  <ExternalRow href={contactHref(c)} class="contact-main">
                    <Icon icon={CONTACT_ICON[c.kind] ?? Link} size={22} class="row-icon" />
                    <span class="contact-text">
                      <span class="contact-value">{c.value}</span>
                      <span class="quiet-line">{c.label ?? CONTACT_KIND_LABEL[c.kind] ?? CONTACT_KIND_LABEL.other}</span>
                    </span>
                  </ExternalRow>
                  <IconButton icon={Copy} label={S.person.copyValue(CONTACT_KIND_LABEL[c.kind] ?? CONTACT_KIND_LABEL.other)} size={20} onClick={() => copy(c)} />
                </li>
              ))}
            </ul>
          </Section>
        )}

        {p.tags.length > 0 && (
          <Section label={S.person.tags}>
            <div class="chip-row chip-wrap">
              {p.tags.map((t) => <Chip key={t} label={t} onClick={() => { filterByTag(t); go('#/', true); }} />)}
            </div>
          </Section>
        )}

        {p.notes && (
          <Section label={S.person.notes}>
            <p class="prewrap">{p.notes}</p>
          </Section>
        )}

        {p.birthday && (
          <Section label={S.person.birthday}>
            <p>
              {formatBirthday(p.birthday)}
              {bday && `, ${relativeDay(bday.date, today)}`}
              {bday && bday.turns !== null && bday.turns > 0 && `, ${S.person.turns(bday.turns)}`}
            </p>
          </Section>
        )}

        {(outgoing.length > 0 || incoming.length > 0) && (
          <Section label={S.person.connections} class="section-flush">
            <ul class="rows">
              {outgoing.map(({ link, other }) => (
                <li class="person-row" key={`o:${link.to}:${link.kind}`}>
                  <button type="button" class="person-row-main" onClick={() => go(`#/p/${other!.id}`)}>
                    <Monogram person={other!} />
                    <span class="person-row-text">
                      <span class="person-row-name name">{other!.name}</span>
                      <span class="person-row-line">{LINK_KIND_LABEL[link.kind] ?? LINK_KIND_LABEL.other}</span>
                    </span>
                  </button>
                </li>
              ))}
              {incoming.map(({ from, link }) => (
                <li class="person-row" key={`i:${from.id}:${link.kind}`}>
                  <button type="button" class="person-row-main" onClick={() => go(`#/p/${from.id}`)}>
                    <Monogram person={from} />
                    <span class="person-row-text">
                      <span class="person-row-name name">{from.name}</span>
                      <span class="person-row-line">
                        {link.kind === 'introduced-by' ? S.person.metThrough(firstName(p.name)) : LINK_KIND_LABEL[link.kind] ?? LINK_KIND_LABEL.other}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div class="section-pad">
              <Button variant="quiet" small class="btn-start" onClick={() => setSheet('connect')}>{S.person.addConnection}</Button>
            </div>
          </Section>
        )}

        <Section label={S.person.history} class="section-flush">
          <div class="section-pad">
            <Button variant="secondary" small onClick={addEntry}>{S.person.addEntry}</Button>
          </div>
          {history.length === 0 ? (
            <p class="quiet-line section-pad">{S.person.noHistory}</p>
          ) : (
            <ul class="rows">
              {history.map((h) => <HistoryRow key={h.id} entry={h} selfId={id} today={today} />)}
            </ul>
          )}
        </Section>

        <p class="list-end">{S.person.footer(formatPartialDate(dateOf(p.createdAt)), relativeDay(dateOf(p.updatedAt), today))}</p>
      </div>

      {sheet === 'more' && (
        <Sheet onClose={() => setSheet(null)}>
          {(pick) => (
            <>
              <SheetRow icon={Share2} label={S.person.share} onClick={() => pick(() => void saveFile(`${fileSafe(p.name)}.vcf`, 'text/vcard', toVCard(p)))} />
              <SheetRow icon={Trash2} label={S.person.del} danger onClick={() => pick(() => setDeleting(true))} />
            </>
          )}
        </Sheet>
      )}
      {sheet === 'cadence' && (
        <CadenceSheet value={p.cadenceDays} onClose={() => setSheet(null)} onPick={(days) => act((dd, ts) => patchPerson(dd, id, { cadenceDays: days }, ts))} />
      )}
      {sheet === 'connect' && <ConnectionFlow selfId={id} onAdd={addLink} onClose={() => setSheet(null)} />}
      {deleting && <DeletePersonDialog person={p} onCancel={() => setDeleting(false)} onDeleted={() => back()} />}
    </div>
  );
}

/** "Delete {name}?" — used by the person screen and the edit form. */
export function DeletePersonDialog({ person, onCancel, onDeleted }: { person: PersonT; onCancel: () => void; onDeleted: () => void }) {
  return (
    <Dialog
      title={S.person.delTitle(person.name)}
      body={S.person.delBody}
      confirmLabel={S.person.delConfirm}
      danger
      onCancel={onCancel}
      onConfirm={(close) => void close().then(() => {
        onCancel();
        closingPerson.value = person.id;
        act((d, ts) => deletePerson(d, person.id, ts), S.person.deleted(person.name));
        onDeleted();
      })}
    />
  );
}
