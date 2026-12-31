// Lock screen and the forgot-passphrase flow (build spec, section 12.3). Works offline.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, Fingerprint } from 'lucide-preact';
import { ServiceError, setPassphrase, unlock, unlockWithBiometrics } from '../lib/service';
import { BiometricError } from '../lib/webauthn';
import { nextPaint } from '../app/platform';
import { biometricsOn, enter, showToast } from '../app/store';
import { S } from '../ui/strings';
import { AppMark, Button, IconButton, SecretField, TextArea, VaultUsername } from '../ui/components';
import { useStepFocus } from '../ui/layers';
import { isWrongSecret, reportBug } from '../ui/errors';
import { PassphrasePair, RemoveDeviceDialog, passphrasePairOk } from './shared';

// Biometric failures are counted per launch, not per visit to the lock screen (section 5.7).
let bioFailures = 0;

export function Lock() {
  const [mode, setMode] = useState<'unlock' | 'forgot' | 'corrupt'>('unlock');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [cooling, setCooling] = useState(false);
  const [bioHidden, setBioHidden] = useState(bioFailures >= 3);
  const [keyText, setKeyText] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [removing, setRemoving] = useState(false);
  const root = useRef<HTMLElement>(null);
  const passInput = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);

  const showBio = biometricsOn.value && !bioHidden;
  useStepFocus(root, mode, mode !== 'unlock');
  useEffect(() => {
    // Focus the field on load only without biometrics, so the keyboard does not hide that button.
    if (!biometricsOn.value) passInput.current?.focus({ preventScroll: true });
    return () => clearTimeout(timer.current);
  }, []);

  const fail = (e: unknown) => {
    if (e instanceof ServiceError && e.kind === 'local-corrupt') setMode('corrupt');
    else {
      reportBug(e);
      setError(S.generic.error);
    }
  };

  async function submit() {
    if (!pass || busy || cooling) return;
    setBusy(true);
    setError(null);
    await nextPaint();
    try {
      enter(await unlock({ passphrase: pass }));
    } catch (e) {
      setBusy(false);
      if (isWrongSecret(e)) {
        const n = wrong + 1;
        setWrong(n);
        setPass('');
        setShake((s) => s + 1);
        setError(S.lock.wrong);
        if (n >= 5) {
          setCooling(true);
          timer.current = window.setTimeout(() => setCooling(false), 5000);
        }
        passInput.current?.focus({ preventScroll: true });
      } else fail(e);
    }
  }

  async function biometric() {
    setBioBusy(true);
    setError(null);
    try {
      enter(await unlockWithBiometrics());
    } catch (e) {
      setBioBusy(false);
      if (e instanceof BiometricError && e.kind === 'cancelled') return;
      if (e instanceof ServiceError && e.kind === 'local-corrupt') {
        setMode('corrupt');
        return;
      }
      bioFailures++;
      if (bioFailures >= 3) setBioHidden(true);
      setError(S.lock.bioFailed);
      passInput.current?.focus({ preventScroll: true });
    }
  }

  async function reset() {
    setBusy(true);
    setError(null);
    await nextPaint();
    try {
      const u = await unlock({ recoveryKey: keyText });
      await setPassphrase(u, { recoveryKey: keyText }, next);
      enter(u);
      showToast({ text: S.lock.changed });
    } catch (e) {
      setBusy(false);
      if (isWrongSecret(e)) setError(S.setup.wrongRecovery);
      else fail(e);
    }
  }

  return (
    <main class="auth auth-lock" ref={root}>
      <div class="auth-top">
        {mode === 'forgot' && (
          <IconButton icon={ChevronLeft} label={S.generic.back} size={26} disabled={busy} onClick={() => { setMode('unlock'); setError(null); }} />
        )}
      </div>
      <div class="auth-spacer-a" />
      <div class="auth-card" key={mode}>
        {mode === 'unlock' && (
          <form class="auth-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <AppMark />
            <h1 class="auth-title auth-title-center name">{S.app}</h1>
            <VaultUsername />
            <SecretField
              label={S.lock.passLabel}
              hideLabel
              placeholder={S.lock.passLabel}
              value={pass}
              onValue={setPass}
              autocomplete="current-password"
              enterkeyhint="go"
              showLabel={S.setup.passShow}
              hideText={S.setup.passHide}
              shake={shake}
              inputRef={passInput}
              error={error}
            />
            <Button block type="submit" busy={busy} disabled={!pass || cooling || bioBusy}>{S.lock.unlock}</Button>
            {showBio && (
              <Button variant="secondary" block icon={Fingerprint} busy={bioBusy} disabled={busy} onClick={() => void biometric()}>{S.lock.bio}</Button>
            )}
            <Button variant="quiet" block disabled={busy || bioBusy} onClick={() => { setMode('forgot'); setError(null); }}>{S.lock.forgot}</Button>
          </form>
        )}

        {mode === 'forgot' && (
          <form class="auth-form" onSubmit={(e) => { e.preventDefault(); if (keyText.trim() && passphrasePairOk(next, next2)) void reset(); }}>
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.lock.forgot}</h1>
            <VaultUsername />
            <TextArea
              label={S.lock.recoveryLabel}
              value={keyText}
              onValue={setKeyText}
              mono
              autocapitalize="characters"
              autocorrect="off"
              spellcheck={false}
              autocomplete="off"
              data-autofocus=""
            />
            <PassphrasePair first={next} second={next2} onFirst={setNext} onSecond={setNext2} firstLabel={S.lock.newPassLabel} secondLabel={S.lock.repeatNewLabel} />
            {error && <p class="form-error" role="status">{error}</p>}
            <Button block type="submit" busy={busy} disabled={!keyText.trim() || !passphrasePairOk(next, next2)}>{S.lock.reset}</Button>
            <Button variant="danger" block disabled={busy} onClick={() => setRemoving(true)}>{S.lock.removeLink}</Button>
          </form>
        )}

        {mode === 'corrupt' && (
          <>
            <AppMark />
            <h1 class="auth-title auth-title-center name">{S.app}</h1>
            <p class="auth-body" data-heading tabIndex={-1}>{S.lock.corrupt}</p>
            <Button variant="danger" block onClick={() => setRemoving(true)}>{S.lock.removeDevice}</Button>
          </>
        )}
      </div>
      <div class="auth-spacer-b" />
      {removing && <RemoveDeviceDialog onCancel={() => setRemoving(false)} />}
    </main>
  );
}
