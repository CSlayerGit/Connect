// First-run setup (build spec, section 12.2). One screen that moves through steps.
import { useRef, useState } from 'preact/hooks';
import { ChevronLeft } from 'lucide-preact';
import {
  type Connection, type Probe, type Unlocked, ServiceError, createVault, enableBiometrics, joinVault, probe, setPassphrase,
  setTokenExpiry,
} from '../lib/service';
import { parseRepoRef } from '../lib/github';
import { BiometricError } from '../lib/webauthn';
import { isIOS, isStandalone, nextPaint } from '../app/platform';
import { biometricsPossible, deviceChanged, enter } from '../app/store';
import { S } from '../ui/strings';
import { AppMark, Button, IconButton, SecretField, TextArea, TextField, VaultUsername } from '../ui/components';
import { connectionMessage, isWrongSecret, reportBug } from '../ui/errors';
import { useStepFocus } from '../ui/layers';
import { PassphrasePair, RecoveryKeyStep, passphrasePairOk } from './shared';

type Step = 'ios' | 'connect' | 'create' | 'join' | 'reset' | 'recovery' | 'bio';

/** The prefilled fine-grained token form (section 4.1). Repository selection cannot be prefilled. */
const TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new?name=Connect+phone&description=Connect+vault+sync&contents=write&expires_in=365';

export function Setup() {
  const [step, setStep] = useState<Step>(() => (isIOS() && !isStandalone() ? 'ios' : 'connect'));
  const [repoText, setRepoText] = useState('');
  const [token, setToken] = useState('');
  const [expires, setExpires] = useState('');
  const [conn, setConn] = useState<Connection | null>(null);
  const [found, setFound] = useState<Probe | null>(null);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [useKey, setUseKey] = useState(false);
  const [keyText, setKeyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [unlocked, setUnlocked] = useState<Unlocked | null>(null);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [pending, setPending] = useState(false);

  const card = useRef<HTMLElement>(null);
  useStepFocus(card, step);

  const to = (s: Step) => {
    setError(null);
    setStep(s);
  };
  const finish = (u: Unlocked) => enter(u);
  const afterKeys = (u: Unlocked) => (biometricsPossible.value ? to('bio') : finish(u));

  async function check() {
    const ref = parseRepoRef(repoText);
    if (!ref) {
      setError(S.conn.parse);
      return;
    }
    const c: Connection = { ...ref, token: token.trim() };
    setBusy(true);
    setError(null);
    try {
      const p = await probe(c);
      setConn(c);
      setFound(p);
      setPass('');
      setPass2('');
      to(p.remote ? 'join' : 'create');
    } catch (e) {
      setError(connectionMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    if (!conn) return;
    setBusy(true);
    setError(null);
    await nextPaint(); // let the spinner paint before Argon2 blocks the thread
    try {
      const r = await createVault(conn, pass);
      if (expires) await setTokenExpiry(expires);
      setUnlocked(r.unlocked);
      setRecoveryKey(r.recoveryKey);
      setPending(!!r.syncError);
      to('recovery');
    } catch (e) {
      if (e instanceof ServiceError && e.kind === 'vault-exists') {
        // Another device created the vault since the check: look again and offer to unlock it.
        try {
          const p = await probe(conn);
          setFound(p);
          setPass('');
          setPass2('');
          to(p.remote ? 'join' : 'create');
        } catch (e2) {
          setError(connectionMessage(e2));
        }
      } else {
        setError(connectionMessage(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    if (!conn || !found?.remote) return;
    setBusy(true);
    setError(null);
    await nextPaint();
    try {
      const u = await joinVault(conn, found.remote, useKey ? { recoveryKey: keyText } : { passphrase: pass });
      if (expires) await setTokenExpiry(expires);
      setUnlocked(u);
      if (useKey) {
        setPass('');
        setPass2('');
        to('reset');
      } else {
        afterKeys(u);
      }
    } catch (e) {
      if (isWrongSecret(e)) {
        setError(useKey ? S.setup.wrongRecovery : S.setup.wrongPass);
        setShake((n) => n + 1);
        if (!useKey) setPass('');
      } else {
        setError(connectionMessage(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!unlocked) return;
    setBusy(true);
    setError(null);
    await nextPaint();
    try {
      await setPassphrase(unlocked, { recoveryKey: keyText }, pass);
      setKeyText('');
      afterKeys(unlocked);
    } catch (e) {
      reportBug(e);
      setError(S.generic.error);
    } finally {
      setBusy(false);
    }
  }

  async function turnOnBiometrics() {
    if (!unlocked) return;
    setBusy(true);
    setError(null);
    try {
      await enableBiometrics(unlocked, { passphrase: pass });
      await deviceChanged();
      finish(unlocked);
    } catch (e) {
      if (e instanceof BiometricError && e.kind === 'cancelled') {
        // stay on the step
      } else if (e instanceof BiometricError) {
        setError(S.setup.bioUnavailable);
      } else {
        reportBug(e);
        setError(S.generic.error);
      }
    } finally {
      setBusy(false);
    }
  }

  const canGoBack = step === 'create' || step === 'join' || (step === 'connect' && isIOS() && !isStandalone());
  const goBack = () => {
    if (step === 'connect') to('ios');
    else {
      setUseKey(false);
      to('connect');
    }
  };
  const repoName = conn ? `${conn.owner}/${conn.repo}` : '';

  return (
    <main class="auth" ref={card}>
      <div class="auth-top">
        {canGoBack && <IconButton icon={ChevronLeft} label={S.generic.back} size={26} onClick={goBack} disabled={busy} />}
      </div>
      <div class="auth-card" key={step}>
        {step === 'ios' && (
          <>
            <AppMark />
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.iosTitle}</h1>
            <p class="auth-body">{S.setup.iosBody}</p>
            <ol class="steps">
              {S.setup.iosSteps.map((s) => <li key={s}>{s}</li>)}
            </ol>
            <Button variant="quiet" block onClick={() => to('connect')}>{S.setup.iosContinue}</Button>
          </>
        )}

        {step === 'connect' && (
          <form class="auth-form" onSubmit={(e) => { e.preventDefault(); void check(); }}>
            <AppMark />
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.connectTitle}</h1>
            <p class="auth-body">{S.setup.connectIntro}</p>
            <TextField
              label={S.setup.repoLabel}
              value={repoText}
              onValue={setRepoText}
              placeholder={S.setup.repoPlaceholder}
              helper={S.setup.repoHelper}
              autocapitalize="off"
              autocorrect="off"
              spellcheck={false}
              autocomplete="off"
              inputmode="url"
              enterkeyhint="next"
            />
            <SecretField
              label={S.setup.tokenLabel}
              value={token}
              onValue={setToken}
              helper={S.setup.tokenHelper}
              autocomplete="off"
              showLabel={S.setup.tokenShow}
              hideText={S.setup.tokenHide}
            />
            <a class="btn btn-quiet btn-small link-btn" href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
              <span>{S.setup.tokenCreate}</span>
            </a>
            <TextField label={S.setup.expiresLabel} value={expires} onValue={setExpires} type="date" helper={S.setup.expiresHelper} />
            {error && <p class="form-error" role="status">{error}</p>}
            <Button block type="submit" busy={busy} disabled={!repoText.trim() || !token.trim()}>{S.setup.check}</Button>
          </form>
        )}

        {step === 'create' && (
          <form class="auth-form" onSubmit={(e) => { e.preventDefault(); if (passphrasePairOk(pass, pass2)) void create(); }}>
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.newPassTitle}</h1>
            <p class="auth-body">{S.setup.newPassBody}</p>
            <VaultUsername />
            <PassphrasePair first={pass} second={pass2} onFirst={setPass} onSecond={setPass2} firstLabel={S.setup.passLabel} secondLabel={S.setup.passRepeatLabel} autofocus />
            {error && <p class="form-error" role="status">{error}</p>}
            <Button block type="submit" busy={busy} disabled={!passphrasePairOk(pass, pass2)}>{S.setup.create}</Button>
          </form>
        )}

        {step === 'join' && (
          <form class="auth-form" onSubmit={(e) => { e.preventDefault(); void join(); }}>
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.joinTitle}</h1>
            <p class="auth-body">{S.setup.joinBody(repoName)}</p>
            <VaultUsername />
            {useKey ? (
              <TextArea
                label={S.setup.recoveryLabel}
                value={keyText}
                onValue={setKeyText}
                mono
                autocapitalize="characters"
                autocorrect="off"
                spellcheck={false}
                autocomplete="off"
                data-autofocus=""
              />
            ) : (
              <SecretField
                label={S.setup.passLabel}
                value={pass}
                onValue={setPass}
                autocomplete="current-password"
                showLabel={S.setup.passShow}
                hideText={S.setup.passHide}
                shake={shake}
                data-autofocus=""
              />
            )}
            {error && <p class="form-error" role="status">{error}</p>}
            <Button block type="submit" busy={busy} disabled={useKey ? !keyText.trim() : !pass}>{S.setup.unlock}</Button>
            {!useKey && <Button variant="quiet" block onClick={() => { setUseKey(true); setError(null); }}>{S.setup.useRecovery}</Button>}
          </form>
        )}

        {step === 'reset' && (
          <form class="auth-form" onSubmit={(e) => { e.preventDefault(); if (passphrasePairOk(pass, pass2)) void reset(); }}>
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.resetTitle}</h1>
            <VaultUsername />
            <PassphrasePair first={pass} second={pass2} onFirst={setPass} onSecond={setPass2} firstLabel={S.setup.passLabel} secondLabel={S.setup.passRepeatLabel} autofocus />
            {error && <p class="form-error" role="status">{error}</p>}
            <Button block type="submit" busy={busy} disabled={!passphrasePairOk(pass, pass2)}>{S.generic.save}</Button>
          </form>
        )}

        {step === 'recovery' && unlocked && (
          <RecoveryKeyStep recoveryKey={recoveryKey} pending={pending} onContinue={() => { setRecoveryKey(''); afterKeys(unlocked); }} />
        )}

        {step === 'bio' && unlocked && (
          <>
            <AppMark />
            <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.bioTitle}</h1>
            <p class="auth-body">{S.setup.bioBody}</p>
            {error && <p class="form-error" role="status">{error}</p>}
            <Button block busy={busy} onClick={() => void turnOnBiometrics()}>{S.setup.bioOn}</Button>
            <Button variant="quiet" block disabled={busy} onClick={() => finish(unlocked)}>{S.setup.bioLater}</Button>
          </>
        )}
      </div>
    </main>
  );
}
