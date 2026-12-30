# Connect

A private, encrypted record of the people you know. Connect is a static web app with no server. It is hosted from this public repository with GitHub Pages; your data lives, encrypted, in a separate private repository that only you control.

- App: `https://cslayergit.github.io/Connect/`
- Build spec: [`SPEC.md`](SPEC.md). Build notes and open items: [`DECISIONS.md`](DECISIONS.md).

## First setup

1. **Protect your GitHub account.** Turn on two-factor authentication. Whoever controls the account controls both the app code and the encrypted file.
2. **Turn on Pages for this repository.** Settings, Pages, Build and deployment, Source: **GitHub Actions**. Every push to `main` is then tested, built and published.
3. **Create an access token on the device you are setting up.**
   - Open the token form on GitHub: Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token. The setup screen has a button that opens it prefilled.
   - Repository access: **Only select repositories**, then choose your private data repository.
   - Permissions: Contents: Read and write. Metadata: Read-only. Nothing else.
   - Copy the token. It is shown once.
4. **Install the app, then set it up.** On your phone open the app address, add it to the Home Screen, and open it from the Home Screen icon. On an iPhone this order matters: the installed app has its own storage, separate from Safari's.
5. **Connect your storage.** Enter the data repository as `username/repository`, paste the token, and optionally the day the token expires.
6. **Choose a passphrase** of at least 12 characters. Four or five random words work well. Connect cannot reset it.
7. **Save your recovery key.** It is shown once. Print it or keep it in a password manager. It is the only other way in.
8. Optionally turn on Face ID or fingerprint unlock.

## Add a device

1. On the new device, open the app address and install it to the Home Screen.
2. Create a new token for this device, named after the device (step 3 above).
3. Run setup. Connect finds your vault and asks for your passphrase.
4. Optionally turn on biometric unlock. It is set per device.

## Replace a token

Create a new token on GitHub, then in Connect: Settings, Sync, Replace access token. Delete the old token on GitHub. Nothing else changes. Connect reminds you two weeks before the expiry date you gave it.

## Lost or stolen device

1. On GitHub, delete that device's token. The device can no longer read or write the repository.
2. The copy on the device stays encrypted under your passphrase. If the passphrase was weak or may be known, treat the data as exposed: changing the passphrase later does not re-encrypt a copy someone already holds.

## Forgotten passphrase, lost recovery key

| Situation | What to do |
| --- | --- |
| Passphrase forgotten | Lock screen, "Forgot your passphrase?", enter the recovery key, choose a new passphrase |
| Recovery key lost, passphrase known | Settings, Security, "Make a new recovery key". The old key stops working |
| Both lost, but a device still unlocks with biometrics | Export a readable copy at once (Settings, Your data), then create a new vault and import it |
| Everything lost | The data cannot be recovered. That is the design |

## Back up and move data

- **Export encrypted backup** saves the vault exactly as it is stored on GitHub. It opens only with your passphrase or recovery key.
- **Export readable copy** saves plain JSON. Anyone who gets that file can read it.
- **Import** takes a `.vcf` contacts file, or a Connect export.

## Go back to an earlier version

Every sync is a commit in the data repository. A device that still holds newer data would merge it back in, so a true rollback has three steps:

1. On every device: Settings, Your data, "Remove from this device".
2. On GitHub, restore the wanted version of `vault.json`: open the commit, copy the file, commit it again.
3. Set each device up again.

## Compact the data repository's history

Needed only when Settings, Sync shows the repository above 500 MB. Run it on a computer. Devices keep working, because the file's content does not change. It discards the earlier versions that a rollback relies on, so export an encrypted backup first.

```bash
git clone https://github.com/<you>/<data-repository> && cd <data-repository>
git checkout --orphan compact && git add -A && git commit -m "Connect: compact history"
git branch -M main && git push --force origin main
```

## Update the app

Push to `main` in this repository. The workflow tests, builds and deploys. Open devices show "A new version of Connect is ready." the next time they come to the foreground. If a change raises the data `schema`, update every device before editing on any of them.

Moving to a custom domain later gives the app a new origin, and storage does not move with it: each device runs setup again and joins the existing vault, and biometric unlock must be turned on again.

## Keyboard on a laptop

| Key | Does |
| --- | --- |
| `/` | Search |
| `n` | Add a person |
| `Esc` | Close the top screen, sheet or dialog |
| `Ctrl` or `Cmd` + `L` | Lock |

## For developers

| Command | What it does |
| --- | --- |
| `npm ci` | Install exact dependency versions |
| `npm test` | Run the unit tests |
| `npm run dev` | Local dev server. No CSP and no service worker. Adds `window.__seed(n)` to create invented people |
| `npm run build` | Type-check, then build `dist/` including `sw.js` and the CSP meta tag |
| `npm run preview` | Serve `dist/` locally with CSP and service worker active |
| `npm run icons` | Regenerate PNG icons from `public/icons/icon.svg` |

Layout:

- `src/lib/` — framework-free core: encryption, vault file format, GitHub client, sync engine, device flows, data operations, search, vCard. Covered by `tests/`.
- `src/app/` — signals store, sync scheduler and auto-lock, router, preferences, service-worker client.
- `src/ui/` — every sentence (`strings.ts`), shared components, the screen stack, interface state.
- `src/screens/` — one file per screen.
- `src/styles/` — design tokens, reset, component and screen styles.
- `sw.template.js`, `vite.config.ts` — service worker and build plugin.
- `.github/workflows/deploy.yml` — test, build and publish to GitHub Pages on every push to `main`.

### Security rules for contributors

- Do not add a network destination. The Content-Security-Policy in `vite.config.ts` allows only this origin and `api.github.com`.
- Do not add a runtime dependency without a strong reason; every dependency can read the unlocked vault.
- Do not send any request header to GitHub other than `Authorization`, `Accept`, `Content-Type`, `If-None-Match` (CORS).
- Never change the frozen test vectors in `tests/core.test.ts`. A vault written by version 1 must open forever.
- Put no real personal data in this repository: not in tests, fixtures, screenshots or commit messages.
