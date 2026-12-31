// Settings tab and its pages (build spec, sections 12.11 and 12.12).
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  type LucideIcon, ChevronRight, Database, Download, Info, KeyRound, Lock as LockIcon, Palette, Pencil, RefreshCw, ShieldCheck,
  Tag, Trash2, Upload, Users,
} from 'lucide-preact';
import type { RepoInfo } from '../lib/github';
import {
  type Secret, type Unlocked, disableBiometrics, enableBiometrics, newRecoveryKey, repoInfo, setPassphrase, updateToken,
} from '../lib/service';
import { BiometricError } from '../lib/webauthn';
import { normalizeTag, renameTag } from '../lib/people';
import { exportEncrypted, exportPlain } from '../lib/transfer';
import { nextPaint, saveFile } from '../app/platform';
import {
  act, biometricsOn, biometricsPossible, changedOutsideAct, deviceChanged, lock, showToast, tags, todayStr, vault,
} from '../app/store';
import { AUTO_LOCK_CHOICES, type Theme, autoLockMin, theme } from '../app/prefs';
import { back, go } from '../app/router';
import { kick, syncView } from '../app/scheduler';
import { applyUpdate, checkForUpdate, updateReady } from '../app/sw-client';
import { S, SYNC_MESSAGE } from '../ui/strings';
import { sourceUrl, timeAgo } from '../ui/format';
import {
  Banner, Button, EmptyState, Icon, LargeTitle, ScreenHeader, SecretField, Section, SelectField, Switch, TextField, VaultUsername, cx, useNav,
} from '../ui/components';
import { Dialog, Sheet, SheetRow, useEscape } from '../ui/layers';
import { connectionMessage, isWrongSecret, reportBug, toastBug } from '../ui/errors';
import { filterByTag } from '../ui/ui-state';
import { PassphrasePair, RecoveryKeyStep, RemoveDeviceDialog, passphrasePairOk } from './shared';

/** Re-render on a timer so "Synced 3 minutes ago" stays true. */
function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, []);
  return now;
}

function syncSummary(now: number): string {
  const v = syncView.value;
  if (v.status === 'error') return S.settings.attention;
  if (v.status === 'offline') return S.settings.offline;
  if (v.status === 'syncing' || v.lastSyncAt === null) return S.sync.syncing;
  return S.settings.syncedAgo(timeAgo(v.lastSyncAt, now));
}

function Row({ icon, label, value, onClick, chevron = true, danger }: {
  icon: LucideIcon;
  label: string;
  value?: string;
  onClick: () => void;
  chevron?: boolean;
  danger?: boolean;
}) {
  return (
    <li>
      <button type="button" class={cx('settings-row', danger && 'settings-row-danger')} onClick={onClick}>
        <Icon icon={icon} size={22} class="row-icon" />
        <span class="settings-row-label">{label}</span>
        {value && <span class="settings-row-value">{value}</span>}
        {chevron && <Icon icon={ChevronRight} size={20} class="settings-row-chevron" />}
      </button>
    </li>
  );
}

export function Settings() {
  const now = useNow();
  const themes: [Theme, string][] = [['system', S.settings.themeSystem], ['light', S.settings.themeLight], ['dark', S.settings.themeDark]];
  const nav = useNav();
  return (
    <div class="screen screen-nav" ref={nav}>
      <ScreenHeader title={S.settings.title} collapse />
      <div class="scroll">
        <LargeTitle>{S.settings.title}</LargeTitle>
        <ul class="rows settings-rows">
          <Row icon={RefreshCw} label={S.settings.sync} value={syncSummary(now)} onClick={() => go('#/settings/sync')} />
          <Row icon={ShieldCheck} label={S.settings.security} onClick={() => go('#/settings/security')} />
          <Row icon={Database} label={S.settings.data} onClick={() => go('#/settings/data')} />
          <Row icon={Tag} label={S.settings.tags} onClick={() => go('#/settings/tags')} />
          <li class="settings-row settings-row-static">
            <Icon icon={Palette} size={22} class="row-icon" />
            <span class="settings-row-label" id="appearance-label">{S.settings.appearance}</span>
            <span class="segmented" role="radiogroup" aria-labelledby="appearance-label" data-on={themes.findIndex(([value]) => value === theme.value)}>
              <span class="segment-thumb" aria-hidden="true" />
              {themes.map(([value, label]) => (
                <button type="button" key={value} role="radio" aria-checked={theme.value === value} class={cx('segment', theme.value === value && 'segment-on')} onClick={() => { theme.value = value; }}>
                  {label}
                </button>
              ))}
            </span>
          </li>
          <Row icon={Info} label={S.settings.about} onClick={() => go('#/settings/about')} />
          <Row icon={LockIcon} label={S.settings.lockNow} chevron={false} onClick={() => void lock()} />
        </ul>
      </div>
    </div>
  );
}

function Page({ title, children }: { title: string; children: ComponentChildren }) {
  useEscape(() => back('#/settings'));
  const nav = useNav();
  return (
    <div class="screen screen-nav" ref={nav}>
      <ScreenHeader title={title} onBack={() => back('#/settings')} />
      <div class="scroll page">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------- Sync

function SyncPage() {
  const now = useNow();
  const v = syncView.value;
  const u = vault();
  const repoName = `${u.connection.owner}/${u.connection.repo}`;
  const [info, setInfo] = useState<RepoInfo | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [token, setToken] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tokenInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    repoInfo(u).then((r) => { if (live) setInfo(r); }).catch(() => undefined); // offline: the size line is simply absent
    return () => { live = false; };
  }, []);

  const msg = v.status === 'error' && v.error && v.error !== 'offline' ? SYNC_MESSAGE[v.error] : null;
  const runAction = () => {
    if (!msg) return;
    if (msg.action === 'token') {
      tokenInput.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      tokenInput.current?.focus({ preventScroll: true });
    } else if (msg.action === 'overwrite') setConfirming(true);
    else if (msg.action === 'reload') void lock().then(applyUpdate);
    else void kick();
  };

  async function saveToken() {
    setBusy(true);
    setError(null);
    try {
      await updateToken(vault(), token.trim(), expires || null);
      await deviceChanged();
      setToken('');
      setExpires('');
      void kick();
      showToast({ text: S.settings.tokenReplaced });
    } catch (e) {
      setError(connectionMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const mb = info ? info.sizeKb / 1024 : 0;
  return (
    <Page title={S.settings.sync}>
      {msg ? (
        <div class="notice notice-error" role="status">
          <h2 class="notice-title">{msg.title}</h2>
          <p>{msg.body(repoName)}</p>
          <Button variant="secondary" small onClick={runAction}>{msg.button}</Button>
        </div>
      ) : (
        <p class="status-line" role="status">
          {v.status === 'offline' ? S.settings.syncOffline : v.status === 'syncing' || v.lastSyncAt === null ? S.sync.syncing : S.settings.syncedAgo(timeAgo(v.lastSyncAt, now))}
        </p>
      )}
      <dl class="facts">
        <div><dt>{S.settings.repo}</dt><dd>{repoName}</dd></div>
        {info && (
          <div>
            <dt>{S.settings.repoSize}</dt>
            <dd>{S.settings.mb(mb < 10 ? mb.toFixed(1) : String(Math.round(mb)))}{mb > 500 && ` ${S.settings.compact}`}</dd>
          </div>
        )}
      </dl>
      <Button variant="secondary" icon={RefreshCw} busy={v.status === 'syncing'} onClick={() => void kick()}>{S.settings.syncNow}</Button>

      <Section label={S.settings.replaceToken}>
        <form class="stack" onSubmit={(e) => { e.preventDefault(); if (token.trim()) void saveToken(); }}>
          <SecretField label={S.settings.newToken} value={token} onValue={setToken} autocomplete="off" showLabel={S.setup.tokenShow} hideText={S.setup.tokenHide} inputRef={tokenInput} />
          <TextField label={S.settings.expiresOn} type="date" value={expires} onValue={setExpires} helper={S.setup.expiresHelper} />
          {error && <p class="form-error" role="status">{error}</p>}
          <Button type="submit" busy={busy} disabled={!token.trim()}>{S.settings.saveToken}</Button>
        </form>
      </Section>

      {confirming && (
        <Dialog
          title={S.sync.overwriteTitle}
          body={S.sync.overwriteBody}
          confirmLabel={S.sync.overwriteConfirm}
          danger
          onCancel={() => setConfirming(false)}
          onConfirm={(close) => void close().then(() => {
            setConfirming(false);
            void kick({ overwriteRemote: true });
          })}
        />
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- Security

/** Asks for the current passphrase, runs `run` with it, and stays open with "Wrong passphrase." when it is wrong. */
function PassphraseDialog({ title, warn, confirmLabel, run, onCancel, onDone }: {
  title: string;
  warn?: string;
  confirmLabel: string;
  run: (u: Unlocked, proof: Secret) => Promise<void>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  return (
    <Dialog
      title={title}
      warn={warn}
      confirmLabel={confirmLabel}
      busy={busy}
      confirmDisabled={!pass}
      onCancel={onCancel}
      onConfirm={(close) => {
        setBusy(true);
        setError(null);
        void nextPaint()
          .then(() => run(vault(), { passphrase: pass }))
          .then(() => close())
          .then(onDone)
          .catch((e) => {
            setBusy(false);
            if (isWrongSecret(e)) {
              setError(S.lock.wrong);
              setShake((n) => n + 1);
              setPass('');
            } else if (e instanceof BiometricError) {
              if (e.kind !== 'cancelled') setError(S.setup.bioUnavailable);
            } else {
              reportBug(e);
              setError(S.generic.error);
            }
          });
      }}
    >
      <VaultUsername />
      <SecretField
        label={S.settings.currentPass}
        value={pass}
        onValue={setPass}
        autocomplete="current-password"
        showLabel={S.setup.passShow}
        hideText={S.setup.passHide}
        error={error}
        shake={shake}
        data-autofocus=""
      />
    </Dialog>
  );
}

function SecurityPage() {
  const [dialog, setDialog] = useState<'bio' | 'recovery' | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [recoveryKey, setRecoveryKey] = useState('');
  const made = useRef('');

  async function changePassphrase() {
    setBusy(true);
    setError(null);
    await nextPaint();
    try {
      await setPassphrase(vault(), { passphrase: current }, next);
      changedOutsideAct();
      setCurrent('');
      setNext('');
      setNext2('');
      showToast({ text: S.settings.passChanged });
    } catch (e) {
      if (isWrongSecret(e)) {
        setError(S.lock.wrong);
        setShake((n) => n + 1);
      } else {
        reportBug(e);
        setError(S.generic.error);
      }
    } finally {
      setBusy(false);
    }
  }

  if (recoveryKey) {
    return (
      <div class="screen">
        <div class="scroll">
          <div class="auth-card auth-card-page">
            <RecoveryKeyStep recoveryKey={recoveryKey} onContinue={() => setRecoveryKey('')} />
          </div>
        </div>
      </div>
    );
  }

  const lockOptions = AUTO_LOCK_CHOICES.map((m) => ({ value: String(m), label: S.settings.autoLockChoice[m]! }));
  return (
    <Page title={S.settings.security}>
      <SelectField label={S.settings.autoLock} value={String(autoLockMin.value)} options={lockOptions} onValue={(v) => { autoLockMin.value = Number(v); }} />

      {biometricsPossible.value && (
        <>
          <Switch
            label={S.settings.bio}
            checked={biometricsOn.value}
            onChange={(on) => {
              setNote(null);
              if (on) setDialog('bio');
              else void disableBiometrics().then(deviceChanged).then(() => setNote(S.settings.bioOff)).catch(toastBug);
            }}
          />
          {note && <p class="field-msg" role="status">{note}</p>}
        </>
      )}

      <Section label={S.settings.changePass}>
        <form class="stack" onSubmit={(e) => { e.preventDefault(); if (current && passphrasePairOk(next, next2)) void changePassphrase(); }}>
          <VaultUsername />
          <SecretField label={S.settings.currentPass} value={current} onValue={setCurrent} autocomplete="current-password" showLabel={S.setup.passShow} hideText={S.setup.passHide} error={error} shake={shake} />
          <PassphrasePair first={next} second={next2} onFirst={setNext} onSecond={setNext2} firstLabel={S.settings.newPass} secondLabel={S.settings.repeatNewPass} />
          <Button type="submit" busy={busy} disabled={!current || !passphrasePairOk(next, next2)}>{S.settings.changePass}</Button>
          <p class="field-msg">{S.settings.passNote}</p>
        </form>
      </Section>

      <Section label={S.settings.recoveryKey}>
        <Button variant="secondary" icon={KeyRound} onClick={() => setDialog('recovery')}>{S.settings.newRecovery}</Button>
      </Section>

      {dialog === 'bio' && (
        <PassphraseDialog
          title={S.settings.bio}
          confirmLabel={S.setup.bioOn}
          run={(u, proof) => enableBiometrics(u, proof).then(deviceChanged)}
          onCancel={() => setDialog(null)}
          onDone={() => setDialog(null)}
        />
      )}
      {dialog === 'recovery' && (
        <PassphraseDialog
          title={S.settings.newRecovery}
          warn={S.settings.recoveryWarn}
          confirmLabel={S.setup.recoveryContinue}
          run={async (u, proof) => {
            made.current = await newRecoveryKey(u, proof);
            changedOutsideAct();
          }}
          onCancel={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setRecoveryKey(made.current);
            made.current = '';
          }}
        />
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- Your data

function DataPage() {
  const [dialog, setDialog] = useState<'plain' | 'remove' | null>(null);
  const day = todayStr.value;
  return (
    <Page title={S.settings.data}>
      <ul class="rows settings-rows flush">
        <Row icon={Upload} label={S.settings.import} onClick={() => go('#/import')} />
        <Row
          icon={Download}
          label={S.settings.exportEncrypted}
          chevron={false}
          onClick={() => void exportEncrypted(vault().session).then((text) => saveFile(S.settings.backupName(day), 'application/json', text)).catch(toastBug)}
        />
      </ul>
      <p class="field-msg row-caption">{S.settings.exportEncryptedCaption}</p>
      <ul class="rows settings-rows flush">
        <Row icon={Download} label={S.settings.exportPlain} chevron={false} onClick={() => setDialog('plain')} />
        <Row icon={Trash2} label={S.settings.removeDevice} chevron={false} danger onClick={() => setDialog('remove')} />
      </ul>
      {dialog === 'plain' && (
        <Dialog
          title={S.settings.plainTitle}
          body={S.settings.plainBody}
          confirmLabel={S.settings.exportConfirm}
          onCancel={() => setDialog(null)}
          onConfirm={(close) => void close().then(() => {
            setDialog(null);
            return saveFile(S.settings.exportName(day), 'application/json', exportPlain(vault().session));
          }).catch(toastBug)}
        />
      )}
      {dialog === 'remove' && <RemoveDeviceDialog onCancel={() => setDialog(null)} />}
    </Page>
  );
}

// ---------------------------------------------------------------- Tags

function TagsPage() {
  const [picked, setPicked] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState('');
  const list = tags.value;
  const target = normalizeTag(name);
  const merges = !!renaming && target !== renaming && list.some(([t]) => t === target);
  return (
    <Page title={S.settings.tags}>
      {list.length === 0 ? (
        <EmptyState icon={Tag} title={S.settings.tags} text={S.settings.noTags} />
      ) : (
        <ul class="rows settings-rows flush">
          {list.map(([t, n]) => (
            <li key={t}>
              <button type="button" class="settings-row" onClick={() => setPicked(t)}>
                <Icon icon={Tag} size={22} class="row-icon" />
                <span class="settings-row-label">{t}</span>
                <span class="settings-row-value">{n}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {picked && (
        <Sheet title={picked} onClose={() => setPicked(null)}>
          {(pick) => (
            <>
              <SheetRow icon={Users} label={S.settings.showPeople} onClick={() => pick(() => { filterByTag(picked); go('#/', true); })} />
              <SheetRow icon={Pencil} label={S.settings.rename} onClick={() => pick(() => { setName(picked); setRenaming(picked); })} />
              <SheetRow icon={Trash2} label={S.settings.deleteTag} danger onClick={() => pick(() => act((d, ts) => renameTag(d, picked, '', ts), S.settings.deletedTag))} />
            </>
          )}
        </Sheet>
      )}
      {renaming && (
        <Dialog
          title={S.settings.rename}
          confirmLabel={merges ? S.settings.merge : S.settings.rename}
          confirmDisabled={!target || target === renaming}
          onCancel={() => setRenaming(null)}
          onConfirm={(close) => void close().then(() => {
            const from = renaming;
            setRenaming(null);
            act((d, ts) => renameTag(d, from, target, ts), S.settings.renamed);
          })}
        >
          <TextField label={S.settings.tagName} hideLabel value={name} onValue={setName} autocapitalize="off" autocorrect="off" spellcheck={false} autocomplete="off" data-autofocus="" />
        </Dialog>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------- About

function AboutPage() {
  const src = sourceUrl(location.hostname, location.pathname);
  return (
    <Page title={S.settings.about}>
      <p class="about-version name">{S.settings.version(__APP_VERSION__, __BUILD_ID__)}</p>
      <p>{S.settings.aboutText}</p>
      {updateReady.value && <Banner text={S.sync.bannerUpdate} action={S.sync.reload} onAction={() => void lock().then(applyUpdate)} />}
      <Button variant="secondary" icon={RefreshCw} onClick={() => checkForUpdate()}>{S.settings.checkUpdates}</Button>
      {src && <a class="btn btn-quiet link-btn" href={src} target="_blank" rel="noopener noreferrer"><span>{S.settings.source}</span></a>}
    </Page>
  );
}

export function SettingsPage({ section }: { section: 'security' | 'sync' | 'data' | 'tags' | 'about' }) {
  switch (section) {
    case 'sync': return <SyncPage />;
    case 'security': return <SecurityPage />;
    case 'data': return <DataPage />;
    case 'tags': return <TagsPage />;
    default: return <AboutPage />;
  }
}
