// Pieces used by more than one screen: the passphrase pair, the recovery key step, the remove-device dialog.
import { useState } from 'preact/hooks';
import { Copy, Download } from 'lucide-preact';
import { wipeDevice } from '../lib/service';
import { copyText, saveFile } from '../app/platform';
import { forgetDevice, showToast } from '../app/store';
import { syncView } from '../app/scheduler';
import { S } from '../ui/strings';
import { passphraseStrength, recoveryLines, strengthLine } from '../ui/format';
import { Banner, Button, Checkbox, SecretField } from '../ui/components';
import { Dialog } from '../ui/layers';
import { toastBug } from '../ui/errors';

export const passphrasePairOk = (first: string, second: string): boolean =>
  passphraseStrength(first) !== 'short' && first === second;

/** "Passphrase" and "Repeat passphrase" with the strength line and the mismatch message (section 12.2, step 2a). */
export function PassphrasePair({ first, second, onFirst, onSecond, firstLabel, secondLabel, autofocus }: {
  first: string;
  second: string;
  onFirst: (v: string) => void;
  onSecond: (v: string) => void;
  firstLabel: string;
  secondLabel: string;
  autofocus?: boolean;
}) {
  const strength = passphraseStrength(first);
  const mismatch = second.length > 0 && first !== second;
  return (
    <>
      <SecretField
        label={firstLabel}
        value={first}
        onValue={onFirst}
        autocomplete="new-password"
        showLabel={S.setup.passShow}
        hideText={S.setup.passHide}
        helper={first ? strengthLine(strength) : S.setup.strengthShort}
        data-autofocus={autofocus ? '' : undefined}
      />
      <SecretField
        label={secondLabel}
        value={second}
        onValue={onSecond}
        autocomplete="new-password"
        showLabel={S.setup.passShow}
        hideText={S.setup.passHide}
        error={mismatch ? S.setup.mismatch : null}
      />
    </>
  );
}

/** The key is shown exactly once. Continue stays disabled until the box is ticked. */
export function RecoveryKeyStep({ recoveryKey, pending, onContinue }: { recoveryKey: string; pending?: boolean; onContinue: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <h1 class="auth-title name" data-heading tabIndex={-1}>{S.setup.recoveryTitle}</h1>
      {pending && <Banner text={S.setup.recoveryPending} />}
      <p class="auth-body">{S.setup.recoveryBody}</p>
      <div class="recovery-key" aria-label={S.setup.recoveryLabel}>
        {recoveryLines(recoveryKey).map((l) => <span key={l}>{l}</span>)}
      </div>
      <div class="button-row">
        <Button
          variant="secondary"
          icon={Copy}
          onClick={() => void copyText(recoveryKey).then((ok) => { if (ok) showToast({ text: S.generic.copied }); })}
        >
          {S.generic.copy}
        </Button>
        <Button variant="secondary" icon={Download} onClick={() => void saveFile(S.setup.recoveryFileName, 'text/plain', recoveryKey + '\n')}>
          {S.setup.recoverySaveFile}
        </Button>
      </div>
      <Checkbox label={S.setup.recoveryCheck} checked={saved} onChange={setSaved} />
      <Button block disabled={!saved} onClick={onContinue}>{S.setup.recoveryContinue}</Button>
    </>
  );
}

/** "Remove Connect from this device?" (sections 12.3 and 12.12). */
export function RemoveDeviceDialog({ onCancel }: { onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={S.settings.removeTitle}
      body={S.settings.removeBody}
      warn={syncView.value.dirty ? S.settings.removeDirty : null}
      confirmLabel={S.settings.removeConfirm}
      danger
      busy={busy}
      onCancel={onCancel}
      onConfirm={(close) => {
        setBusy(true);
        void close()
          .then(() => wipeDevice())
          .then(() => forgetDevice())
          .catch((e) => {
            setBusy(false);
            toastBug(e);
          });
      }}
    />
  );
}
