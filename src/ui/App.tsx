// The top of the interface: one screen per phase, and in the unlocked phase the tabs with the screens stacked above them.
import { useEffect } from 'preact/hooks';
import { phase, lock } from '../app/store';
import { route, go, back } from '../app/router';
import { People, searchInput } from '../screens/People';
import { Today } from '../screens/Today';
import { Settings, SettingsPage } from '../screens/Settings';
import { Person } from '../screens/Person';
import { PersonNew } from '../screens/PersonNew';
import { PersonEdit } from '../screens/PersonEdit';
import { Entry } from '../screens/Entry';
import { Import } from '../screens/Import';
import { Setup } from '../screens/Setup';
import { Lock } from '../screens/Lock';
import { OtherTab, Unsupported } from '../screens/Blocking';
import { Dock, cx } from './components';
import { type LayerSpec, LayerStack, ToastHost } from './layers';
import { currentTab, isTabRoute, runEscape, underPerson } from './ui-state';

const isTyping = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** Laptop keyboard: "/" search, "n" add person, Escape closes the top overlay, Ctrl or Cmd + L locks (section 11.8). */
function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (runEscape()) e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        void lock();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || !isTabRoute(route.peek())) return;
      if (e.key === '/') {
        e.preventDefault();
        if (route.peek().name !== 'people') go('#/', true);
        requestAnimationFrame(() => searchInput.current?.focus());
      } else if (e.key === 'n') {
        e.preventDefault();
        go('#/new');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

function Unlocked() {
  useShortcuts();
  const r = route.value;
  const tab = currentTab.value;
  const under = underPerson.value;

  const layers: LayerSpec[] = [];
  if (r.name === 'settings' && r.section !== 'root') {
    layers.push({ key: `settings:${r.section}`, kind: 'push', node: <SettingsPage section={r.section} />, onBack: () => back('#/settings') });
  }
  if (under) layers.push({ key: `person:${under}`, kind: 'push', node: <Person id={under} />, onBack: () => back() });
  if (r.name === 'person-new') layers.push({ key: 'new', kind: 'modal', node: <PersonNew /> });
  else if (r.name === 'person-edit') layers.push({ key: `edit:${r.id}`, kind: 'modal', node: <PersonEdit id={r.id} /> });
  else if (r.name === 'entry-new') layers.push({ key: 'entry:new', kind: 'modal', node: <Entry personId={r.personId} /> });
  else if (r.name === 'entry-edit') layers.push({ key: `entry:${r.id}`, kind: 'modal', node: <Entry id={r.id} /> });
  else if (r.name === 'import') layers.push({ key: 'import', kind: 'modal', node: <Import /> });

  const covered = layers.length > 0;
  return (
    <>
      <div class="tabs" inert={covered} data-under={layers[0]?.kind}>
        <div class={cx('tab-screen', tab !== 'people' && 'tab-screen-off')} inert={tab !== 'people'}><People /></div>
        {tab === 'today' && <div class="tab-screen"><Today /></div>}
        {tab === 'settings' && <div class="tab-screen"><Settings /></div>}
        <Dock />
      </div>
      <LayerStack layers={layers} />
      <ToastHost />
    </>
  );
}

export function App() {
  switch (phase.value) {
    case 'unsupported': return <Unsupported />;
    case 'other-tab': return <OtherTab />;
    case 'setup': return <><Setup /><ToastHost /></>;
    case 'locked': return <><Lock /><ToastHost /></>;
    case 'unlocked': return <Unlocked />;
    default: return null; // boot: blank paper for a few milliseconds
  }
}
