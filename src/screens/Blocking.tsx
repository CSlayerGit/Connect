// Blocking screens (build spec, section 12.1): centred on paper, app mark above a title.
import { useState } from 'preact/hooks';
import { takeOver, unsupported } from '../app/store';
import { S } from '../ui/strings';
import { AppMark, Button } from '../ui/components';

export function Unsupported() {
  return (
    <main class="auth auth-center">
      <div class="auth-card">
        <AppMark />
        <h1 class="auth-title auth-title-center name">{S.blocking.unsupportedTitle}</h1>
        <p class="auth-body auth-body-center">{S.blocking.unsupportedBody(unsupported.value ?? '')}</p>
      </div>
    </main>
  );
}

export function OtherTab() {
  const [busy, setBusy] = useState(false);
  return (
    <main class="auth auth-center">
      <div class="auth-card">
        <AppMark />
        <h1 class="auth-title auth-title-center name">{S.blocking.otherTabTitle}</h1>
        <p class="auth-body auth-body-center">{S.blocking.otherTabBody}</p>
        <Button block busy={busy} onClick={() => { setBusy(true); void takeOver().finally(() => setBusy(false)); }}>{S.blocking.otherTabButton}</Button>
      </div>
    </main>
  );
}
