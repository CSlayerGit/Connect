// Development helpers. Loaded by main.tsx in the dev server only; never part of a production build.
import { createInteraction, createPerson } from '../lib/people';
import { addDays, today } from '../lib/dates';
import { type Phase, act, phase, showToast, unsupported } from '../app/store';

const FIRST = ['Ada', 'Bo', 'Cleo', 'Dev', 'Esme', 'Finn', 'Gia', 'Hal', 'Ines', 'Jude', 'Kit', 'Lior', 'Mina', 'Noor', 'Otis', 'Pia', 'Quin', 'Rae', 'Sol', 'Tess', 'Uma', 'Vik', 'Wren', 'Xan', 'Yael', 'Zed'];
const LAST = ['Testperson', 'Sample', 'Placeholder', 'Example', 'Invented', 'Fixture', 'Mockley', 'Demoson', 'Trialworth', 'Specimen'];
const TAGS = ['berlin', 'climbing', 'work', 'school', 'design', 'family', 'book club', 'neighbours', 'conference', 'music', 'running', 'chess', 'cooking', 'film'];
const PLACES = ['Lisbon', 'Berlin', 'Oslo', 'Kyoto', 'Lima', 'Accra'];

declare global {
  interface Window {
    __seed: (n: number) => void;
    __phase: (p: Phase) => void;
    __toast: (text?: string) => void;
  }
}

/** Create `n` invented people through act() (performance check, section 13.7). */
window.__seed = (n) => {
  const day = today();
  act((d, ts) => {
    let out = d;
    for (let i = 0; i < n; i++) {
      const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]} ${i + 1}`;
      const r = createPerson(out, {
        name,
        company: i % 3 === 0 ? `Company ${i % 40}` : undefined,
        role: i % 3 === 0 ? 'Designer' : undefined,
        met: { place: PLACES[i % PLACES.length], date: '2024-05', context: i % 2 ? 'Invented meetup, introduced by nobody' : undefined },
        tags: [TAGS[i % TAGS.length]!, TAGS[(i * 3) % TAGS.length]!],
        contacts: i % 4 === 0 ? [{ kind: 'phone', value: `+1 555 01${String(i % 100).padStart(2, '0')}` }, { kind: 'email', value: `person${i}@example.invalid` }] : [],
        birthday: i % 9 === 0 ? addDays(day, i % 28).replace(/^\d{4}/, '1990') : undefined,
        cadenceDays: i % 11 === 0 ? 14 : undefined,
        favorite: i % 17 === 0,
      }, ts - (i % 40) * 86_400_000);
      out = r.data;
      if (i % 5 === 0) out = createInteraction(out, { date: addDays(day, -(i % 60)), kind: 'call', people: [r.id], note: 'Invented call.' }, ts).data;
    }
    return out;
  });
};

/** Force a phase to look at its screen. 'unlocked' needs a real unlock. */
window.__phase = (p) => {
  if (p === 'unsupported') unsupported.value = 'a test feature';
  phase.value = p;
};

window.__toast = (text = 'Test toast') => showToast({ text, action: { label: 'Undo', run: () => undefined } });
