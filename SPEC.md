# Connect build spec

Version of 30 December 2026. Markdown copy of the Connect build spec; the architecture diagram is reduced to text.

## 1. Read this first

This spec tells an executing agent how to finish Connect on top of a tested starter kit. The kit already contains the core: encryption, the vault file format, GitHub sync, device flows, data helpers and app state. The remaining work is the interface (sections 11 and 12), wiring it to the kit, and deployment.

### 1.1 Inputs

1. This document.
2. `connect-starter-kit.zip`, delivered with it. It unpacks to a folder `connect/` that becomes the public repository. The kit is required: this spec describes its contracts but does not repeat its source. The kit also carries a Markdown copy of this spec as SPEC.md, with the diagram as text; if the two ever differ, this document wins.

### 1.2 Rules for the executing agent

1. Unpack the kit, run `npm ci && npm test && npm run build`. All 65 tests must pass before you change anything.
2. Work through the milestones in section 14 in order. Do not start a milestone until the previous one meets its done-criteria.
3. Treat everything in section 5.3 and 5.4 as frozen: algorithms, parameters, associated-data strings, the vault file layout and the test vectors. A vault written today must open forever.
4. Never ask for, type, log or store the owner’s GitHub token, passphrase or recovery key. The owner enters them into the running app on their own device.
5. Put no real personal data into the public repository, in tests, fixtures, screenshots or commit messages.
6. Add no runtime dependency and no network destination. The Content-Security-Policy allows the app’s own origin and `api.github.com` only.
7. Send GitHub no request header other than `Authorization`, `Accept`, `Content-Type` and `If-None-Match` (section 7.1 explains why).
8. All interface text comes from section 12. Where the spec is silent, pick the simplest option that fits sections 11 and 12 and record it in `DECISIONS.md` at the repository root.
9. Every data change in the interface goes through `store.act()`; every screen reads state from the signals in `src/app/store.ts`. Do not call `session.apply()` or IndexedDB from components.

### 1.3 Fixed decisions

| Area | Decision |
| --- | --- |
| Hosting | GitHub Pages from the public repository `CSlayerGit/Connect`, deployed by GitHub Actions, at `https://cslayergit.github.io/Connect/` |
| Data | One file, `vault.json`, on the default branch of the private repository `CSlayerGit/Connect-sync` |
| Backend | None. The browser calls `api.github.com` directly with a fine-grained token limited to `Connect-sync` |
| Encryption | AES-256-GCM via Web Crypto; a random 256-bit data key wrapped separately for each way of unlocking |
| Passphrase hashing | Argon2id, 64 MiB, 3 passes, 1 lane (hash-wasm) |
| Unlocking | Passphrase always; a recovery key; optional biometric passkey per device (WebAuthn PRF) |
| Sync | Whole-file optimistic concurrency on the Git blob SHA; per-record newest-wins merge with tombstones |
| Device storage | IndexedDB holds only ciphertext; localStorage holds three non-sensitive preferences |
| Stack | TypeScript 7.1, Vite 8.4, Preact 11.3 with Signals 2.12, Vitest 5.1, Node 22.12 or newer |
| Runtime dependencies | `preact`, `@preact/signals`, `hash-wasm`, `lucide-preact`. No others |
| Routing | Hash routes (`#/p/<id>`), so GitHub Pages needs no rewrite rules |
| Offline | Hand-written service worker that precaches every built file |
| Language | English. All strings live in `src/ui/strings.ts` |
| Browser floor | Safari 16.4 (iOS and macOS), Chrome and Edge 111, Firefox 113. Biometric unlock needs more (section 5.7) |
| Owner-specific values in code | None. The app asks for the repository at setup; the public repository never names the private one |

### 1.4 What planning verified, and what it could not

Verified on 30 December 2026 with the exact versions in the kit:

- 65 unit tests pass, covering crypto, vault format, merge, sync against a fake GitHub, device flows, data operations, search and vCard.
- Argon2id output matches a second implementation (argon2-cffi) for both parameter sets.
- Type-check and production build pass; `npm audit` reports 0 vulnerabilities.
- In headless Chrome: the built shell runs under the CSP, the service worker precaches 13 files, and the app reloads with the server stopped, including under a `/connect/` sub-path.
- In headless Chrome: the full app layer (first-run setup, edit, debounced push, undo, lock, unlock, reload, second-tab takeover) works against an intercepted `api.github.com`.
- In headless Chrome with a virtual authenticator: the biometric code gets the same 32-byte secret at creation and at every later unlock, and re-enabling replaces the old passkey.

Not verifiable from the planning environment, and therefore explicit milestone checks:

- A real browser calling the real `api.github.com` (CORS behaviour is taken from [GitHub’s CORS documentation](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests)). Checked in M0.
- Real iPhone and Android behaviour: install to Home Screen, storage persistence, biometric unlock inside the installed app. Checked in M9.

### 1.5 Questions for the owner

The owner created both repositories on 30 December 2026. Planning confirmed that `Connect` is public and empty, and that `Connect-sync` is private, empty and has `main` as its default branch. Two questions remain; use the default if the owner does not answer.

| Question | Default |
| --- | --- |
| Custom domain for the app? It gives Connect an origin of its own (section 5.1) | No custom domain |
| Token lifetime? | 1 year, with an in-app reminder 14 days before expiry |

## 2. Product

Connect is a private, single-user database of the people its owner knows. It runs as an installable web app on a phone, encrypts everything on the device, and stores only ciphertext in a private GitHub repository.

### 2.1 What the owner can do (v1 scope)

| Capability | Detail |
| --- | --- |
| Capture a person fast | Name, where you met, tags and one note in a single screen; target under 15 seconds |
| Keep a full profile | Company, role, location, contact methods, birthday, how you met, who introduced you, free notes |
| Log interactions | Dated entries (met, call, message, email, event) attached to one or more people |
| Stay in touch | Optional cadence per person; a Today screen lists who is due and upcoming birthdays |
| Find anyone | Instant search over every field, tag filters, favourites, three sort orders |
| Link people | Typed links between people (introduced by, partner, family, colleague, friend) |
| Work offline | Full read and write offline; changes sync when the network returns |
| Use several devices | Phone and laptop edit the same vault; changes merge per record |
| Unlock quickly | Passphrase always; Face ID, Touch ID or fingerprint where the browser supports it |
| Recover | A printed recovery key opens the vault if the passphrase is forgotten |
| Move data | Import vCard files; export an encrypted backup or plain JSON |

### 2.2 Non-goals for v1

- No server, no accounts, no sharing with other users.
- No push notifications or background reminders. The Today screen is the reminder surface.
- No photos or file attachments. Avatars are coloured initials.
- No two-way sync with the phone’s address book.
- No rotation of the vault’s data key. Changing the passphrase re-wraps the same key.
- No attempt to hide the vault’s size or the times it changes from GitHub.

### 2.3 Quality bars

- Cold start to unlock screen under 1 second on a mid-range phone once installed.
- Unlock under 2 seconds with a passphrase, under 1 second with biometrics.
- Search results update within 50 ms for 2,000 people.
- No request leaves the device except to `api.github.com` and the app’s own origin.
- Nothing readable is ever written to disk or to GitHub: no names, no token, no repository name.

## 3. Architecture

Connect is a static web app with no server of its own. Two GitHub repositories play two unrelated roles: one serves the code, the other stores ciphertext.

*Diagram: Readable data exists only in memory on your device (Connect architecture · device, GitHub Pages, GitHub API)*

Your phone or laptop\
Connect app · Screens, search and forms. Loaded once, then · served offline by its service worker.\
Unlocked vault, in memory only · Your people in readable form, plus the data key. · Opened by passphrase, biometrics or recovery · key. Wiped when the app locks.\
Device storage (IndexedDB) · Encrypted vault copy and encrypted GitHub token. · Lets the app open and edit offline.\
GitHub Pages · Public repo: Connect · Static app files only. · No data, no secrets.\
GitHub API · Private repo: Connect-sync · One file: vault.json. · Ciphertext only. Every sync · is a commit you can restore.\
app files\
encrypted\
vault.json\
encrypted on every save

The app decrypts and encrypts on the device; GitHub only ever receives the sealed file. The two repositories never talk to each other, and the public one contains nothing specific to the owner.

### 3.1 Parts

| Part | Where | Role |
| --- | --- | --- |
| App shell | `https://cslayergit.github.io/Connect/` | HTML, CSS and JavaScript built by Vite, precached by a service worker |
| Core library | `src/lib/` in the kit | Crypto, vault format, GitHub client, sync engine, device flows, data helpers. No DOM, no framework |
| App layer | `src/app/` in the kit | Signals store, sync scheduler, auto-lock, router, service-worker client |
| Interface | `src/ui/`, `src/screens/` (to build) | Preact components that read the store and call its actions |
| Device copy | IndexedDB database `connect` | The encrypted vault and the encrypted connection details (repository name and token) |
| Remote copy | `Connect-sync/vault.json` | The same encrypted vault; every sync is one commit |

### 3.2 Life of an edit

1. The owner saves a form. The screen calls `store.act(change, undoText)`.
2. The store applies the change to the in-memory session, which stamps the record with a fresh timestamp.
3. `engine.flush()` re-encrypts the whole vault and writes it to IndexedDB at once, marked dirty.
4. The scheduler waits 2.5 seconds for further edits, then runs `engine.sync()`.
5. Sync fetches `vault.json` (or gets a 304), merges if another device wrote first, encrypts, and PUTs with the blob SHA it started from.
6. If GitHub answers 409, someone else won the race: fetch, merge and retry, up to 4 attempts.
7. On success the device copy is marked clean. Offline, steps 4 to 6 wait; nothing is lost because step 3 already ran.

## 4. Owner setup

Five things need the owner’s GitHub account. Step 2 is already done. The executing agent does step 3 if the owner has signed in the `gh` CLI; steps 1, 4 and 5 are always the owner’s.

### 4.1 Steps

1. **Protect the account.** Turn on two-factor authentication for the GitHub account. Whoever controls the account controls both the app code and the ciphertext.
2. **Repositories (done).** `CSlayerGit/Connect` is public and receives the kit on `main`. `CSlayerGit/Connect-sync` is private and stays empty: Connect creates `vault.json` in it during first setup. Never put anything else there.
3. **Enable Pages.** In `Connect`: Settings, Pages, Build and deployment, Source: **GitHub Actions**. The kit’s workflow then publishes on every push to `main`.
4. **Create one access token per device**, on that device:
   - Open the prefilled form: `https://github.com/settings/personal-access-tokens/new?name=Connect+phone&description=Connect+vault+sync&contents=write&expires_in=365`
   - Repository access: **Only select repositories**, then choose `Connect-sync`.
   - Permissions must read Contents: Read and write, Metadata: Read-only. Nothing else.
   - Generate, copy, and paste it into Connect’s setup screen. Do not save it anywhere else.
5. **Install, then set up.** On the phone open `https://cslayergit.github.io/Connect/`, add it to the Home Screen, open it from the Home Screen icon, and only then run setup. On iOS an installed web app has its own storage, separate from Safari’s.

### 4.2 Commands for the agent (steps 2 and 3)

```bash
# from the unpacked kit folder
git init -b main && git add -A && git commit -m "Connect starter kit"
git remote add origin https://github.com/CSlayerGit/Connect.git
gh api -X POST repos/CSlayerGit/Connect/pages -f build_type=workflow   # Pages source: GitHub Actions
git push -u origin main
gh run watch                                                         # the first Deploy run must go green

# If GitHub refuses to enable Pages on an empty repository: push first, enable Pages, then
gh workflow run deploy.yml && gh run watch
```

### 4.3 Facts this relies on

- The token form accepts `name`, `description`, `expires_in` and permission parameters such as `contents=write` in the URL ([GitHub changelog, 26 August 2025](https://github.blog/changelog/2025-08-26-template-urls-for-fine-grained-pats-and-updated-permissions-ui)). Repository selection cannot be prefilled.
- Fine-grained tokens on personal accounts may be created with no expiry ([GitHub changelog, 18 October 2024](https://github.blog/changelog/2024-10-18-new-pat-rotation-policies-preview-and-optional-expiration-for-fine-grained-pats/)). This spec still defaults to 365 days.
- GitHub removes tokens that go unused for a year ([managing personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)).
- Reading and writing a file needs only the Contents repository permission ([repository contents API](https://docs.github.com/en/rest/repos/contents)).
- A token is shown once. A device that loses it (reinstall, cleared storage) gets a new token; the vault is unaffected.

## 5. Security design

The vault is sealed with a random 256-bit data key that never leaves the device unwrapped. Everything stored on disk or on GitHub is AES-256-GCM ciphertext or public key-derivation parameters.

### 5.1 Threat model

| Who | What they get | Outcome |
| --- | --- | --- |
| GitHub, or anyone who copies `Connect-sync` | Ciphertext, its size, commit times, Argon2 parameters | Must guess the passphrase at 64 MiB and 3 passes per guess, or the 256-bit recovery key |
| Thief with the locked phone’s storage | The same ciphertext, plus the encrypted token | Same as above. The token cannot be read without the data key |
| Someone holding the unlocked app | Everything on screen | Limited by auto-lock (default 5 minutes) and by re-entering the passphrase for key changes |
| Network attacker | TLS traffic to GitHub | Nothing useful |
| Attacker who changes the app code (stolen GitHub account, poisoned dependency) | The passphrase and data at the next unlock | Not defended by cryptography. Mitigated by account 2FA, five pinned runtime dependencies, a lockfile, a strict CSP and a visible build id |
| Another page on the same origin (any other Pages site under `cslayergit.github.io`) | Can read Connect’s IndexedDB ciphertext and could frame the app | Ciphertext only. The owner must not host untrusted pages on the same account; a custom domain removes the shared origin |
| Owner forgets the passphrase | Nothing lost if the recovery key exists | Reset with the recovery key. Losing both loses the data, by design |

Out of scope: a compromised operating system or browser, someone watching the screen, and coercion.

### 5.2 Keys

| Key | Made from | Lives | Used for |
| --- | --- | --- | --- |
| Data key | 32 random bytes at vault creation; never changes | Memory only, as a non-extractable `CryptoKey` | Encrypts the vault payload and the device’s connection details |
| Passphrase key | Argon2id(passphrase, salt) | Memory, for the length of one unwrap | Wraps the data key in the `passphrase` slot |
| Recovery key | 32 random bytes, shown once as 13 groups of 4 characters | The owner’s paper or password manager | HKDF output wraps the data key in the `recovery` slot |
| Biometric key | 32 bytes from the passkey’s PRF extension | Inside the platform authenticator | HKDF output wraps the data key in a device-only slot |

Changing the passphrase or the recovery key rewrites only that slot. The data key and the payload stay as they are.

### 5.3 Algorithms and parameters (frozen)

| Item | Value |
| --- | --- |
| Cipher | AES-256-GCM, 12-byte random IV per encryption, 128-bit tag, tag appended to ciphertext |
| Passphrase KDF | Argon2id v1.3, memory 65,536 KiB, 3 iterations, parallelism 1, 16-byte random salt, 32-byte output |
| Parameters accepted when reading | memory 19,456 to 262,144 KiB, iterations 2 to 10, parallelism 1 to 4. Anything else is rejected as invalid |
| Passphrase encoding | Unicode NFKC, then UTF-8. No trimming, no case folding |
| Recovery and biometric KDF | HKDF-SHA-256, 16-byte random salt, info `connect/recovery/v1` or `connect/prf/v1` |
| Recovery key text | 32 bytes in Crockford base32 (52 characters), shown as `XXXX-XXXX-...`; reading ignores case, spaces and dashes and maps O to 0, I and L to 1 |
| Payload | `JSON.stringify(data)`, UTF-8, gzip, then AES-GCM |
| Random source | `crypto.getRandomValues` only |

Associated data binds each ciphertext to its vault, purpose and revision. The strings are exact:

```text
slot wrap      connect-vault/v1/<vaultId>/slot/passphrase
               connect-vault/v1/<vaultId>/slot/recovery
               connect-vault/v1/<vaultId>/slot/prf
payload        connect-vault/v1/<vaultId>/payload/<rev>
device secret  connect-device/v1/<vaultId>/secret
```

Because the revision is in the payload’s associated data, an old payload cannot be passed off under a newer revision number, and a slot cannot be moved to another vault.

### 5.4 Vault file (frozen)

`vault.json` is one JSON object. The same object is the device copy in IndexedDB and the encrypted backup file.

```json
{
  "format": "connect-vault",
  "version": 1,
  "vaultId": "e9acf807-84a7-4143-9b1b-b44bb0ca2032",
  "rev": 42,
  "slots": {
    "updatedAt": 1767052800000,
    "passphrase": {
      "kdf": "argon2id", "m": 65536, "t": 3, "p": 1,
      "salt": "<base64, 16 bytes>",
      "iv": "<base64, 12 bytes>",
      "wrapped": "<base64, 48 bytes: data key + tag>"
    },
    "recovery": {
      "kdf": "hkdf-sha256",
      "salt": "<base64, 16 bytes>",
      "iv": "<base64, 12 bytes>",
      "wrapped": "<base64, 48 bytes>"
    }
  },
  "payload": { "alg": "A256GCM", "zip": "gzip", "iv": "<base64, 12 bytes>", "ct": "<base64>" }
}
```

| Field | Rule |
| --- | --- |
| `version` | Container version. A reader that sees a higher number stops with “app outdated” and never writes |
| `vaultId` | UUID, fixed for the life of the vault. A different id on GitHub means a different vault: stop, do not merge |
| `rev` | Integer from 1, plus 1 on every push. Informational, and part of the payload’s associated data |
| `slots.updatedAt` | The two slots travel together; the newer `updatedAt` wins as a whole during merge |
| `payload.ct` | Decrypts to the data model in section 6, which carries its own `schema` number |

`parseVaultFile()` validates every field, including exact base64 lengths, before any key is derived. Base64 is standard with padding.

### 5.5 Handling rules for the interface

- New passphrases need at least 12 characters. Show a three-step strength hint (section 12.3); do not enforce character classes.
- Changing the passphrase, making a new recovery key, and enabling biometrics all require the current passphrase (or recovery key) again, even while unlocked. The service functions take it as their `proof` argument.
- Show the recovery key exactly once, at creation, with Copy and Save as file. The owner must tick “I have saved my recovery key” to continue. It is never stored.
- Never write a secret or any personal data to `console`, the URL, `localStorage`, `sessionStorage` or an error report.
- Run Argon2 only after the spinner has painted: `await nextPaint()` first, because hashing blocks the main thread for roughly 0.3 to 1.5 seconds.
- Passphrase inputs: `type="password"`, `autocomplete="current-password"` (unlock) or `"new-password"` (create), with a hidden `autocomplete="username"` field valued `Connect vault` so password managers can file it.
- Token input: `type="password"`, `autocomplete="off"`, `autocapitalize="off"`, `autocorrect="off"`, `spellcheck=false`, with a show/hide toggle.
- External links open only from an explicit tap, with `rel="noopener noreferrer"` and `target="_blank"`.

### 5.6 Browser hardening

The build injects this policy as the first element of `<head>` (production only; the dev server needs inline styles):

```text
default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self';
font-src 'self'; connect-src 'self' https://api.github.com; manifest-src 'self';
worker-src 'self'; base-uri 'none'; form-action 'none'
```

- `'wasm-unsafe-eval'` exists only for the Argon2 WebAssembly module. It does not permit JavaScript `eval`.
- No inline `<script>`, no inline `style=""` attribute in markup. Styles set from JavaScript through `element.style` are allowed and are what Preact uses.
- No `data:` or `blob:` images. Icons are inline SVG components; the only bitmap files are the app icons.
- `frame-ancestors` cannot be set from a meta tag. `main.tsx` therefore starts with: if `window.top !== window.self`, render nothing and stop.
- `index.html` carries `<meta name="referrer" content="no-referrer">` and `noindex, nofollow`.
- `fetch` to GitHub uses `cache: 'no-store'`, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`.

### 5.7 Biometric unlock

Biometric unlock is a convenience layer on one device. It never replaces the passphrase, and nothing about it is stored on GitHub.

1. **Enable** (Settings, Security): ask for the passphrase, verify it, then call `enableBiometrics()`. It creates a platform passkey named “Connect vault” with the PRF extension, derives a key from the PRF output, wraps the data key with it and stores that slot in the IndexedDB `device` record.
2. **Unlock**: the lock screen shows “Unlock with Face ID or fingerprint” when `store.biometricsOn` is true. The tap calls `unlockWithBiometrics()`. Always start it from a tap, never on page load.
3. **Failure**: any `BiometricError` or `wrong-secret` falls back to the passphrase field with one line of explanation. Three failures in a row hide the button until the next launch.
4. **Disable**: `disableBiometrics()` deletes the slot. Tell the owner the passkey itself stays in the phone’s password manager until they remove it there.

| Platform | Works when |
| --- | --- |
| iPhone, iPad | iOS or iPadOS 18.4 or newer with iCloud Keychain (Apple Passwords). 18.0 to 18.3 had PRF bugs |
| Android | Chrome, Edge or Samsung Internet with Google Password Manager |
| Mac | macOS 15 or newer: Safari 18, Chrome 132, Firefox 139 |
| Windows | Windows 11 24H2 or 25H2 with the February 2026 update, Chrome or Edge 147, Firefox 148 |
| Third-party password managers | Often return no PRF value. The code detects this (`no-prf`) and the interface says biometric unlock is not available with that password manager |

Platform facts come from [Corbado’s PRF support tracker](https://www.corbado.com/blog/passkeys-prf-webauthn), updated December 2026. `biometricsAvailable()` hides the feature where it cannot work; the only reliable test is trying, so the enable flow must handle `no-prf` and `unsupported` gracefully.

## 6. Data model

The decrypted payload is one object with two record maps and a settings record. Types live in `src/lib/model.ts`; every write goes through the pure functions in `src/lib/people.ts`.

```ts
interface VaultData {
  schema: 1;
  people: Record<ID, Person>;             // includes tombstones
  interactions: Record<ID, Interaction>;  // "History" in the interface
  settings: { updatedAt: number; [key: string]: unknown };  // reserved, synced
}
```

### 6.1 Person

| Field | Type | Rule |
| --- | --- | --- |
| `id` | string | `crypto.randomUUID()`, never reused |
| `createdAt`, `updatedAt` | number | Milliseconds from `session.now()` (section 6.4) |
| `deletedAt` | number, optional | Present means tombstone: all other fields are emptied |
| `name` | string | Required, 1 to 120 characters after trimming |
| `nickname`, `company`, `role`, `location` | string, optional | Up to 120 characters each |
| `met` | `{ date?, place?, context? }`, optional | `date` is `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; `place` up to 160; `context` up to 500 |
| `tags` | string\[\] | Lower case, single-spaced, no `#`, up to 32 characters each, at most 20, no duplicates |
| `contacts` | `{ kind, value, label? }[]` | At most 20. `kind` is one of phone, email, whatsapp, telegram, signal, linkedin, instagram, x, website, address, other |
| `birthday` | string, optional | `YYYY-MM-DD`, or `--MM-DD` when the year is unknown |
| `notes` | string, optional | Plain text, up to 20,000 characters, line breaks kept |
| `links` | `{ to, kind, note? }[]` | Points at another person. `kind` is introduced-by, partner, family, friend, colleague or other. Stored one way; the other side is derived by `backlinks()` |
| `cadenceDays` | number, optional | Stay-in-touch interval. The interface offers 14, 30, 90, 182, 365 |
| `snoozeUntil` | `YYYY-MM-DD`, optional | Hides the person from “Reach out” until that day |
| `favorite` | `true`, optional | Absent when false |

### 6.2 Interaction (history entry)

| Field | Type | Rule |
| --- | --- | --- |
| `id`, `createdAt`, `updatedAt`, `deletedAt` | as above |  |
| `date` | `YYYY-MM-DD` | Required. May be in the future; future entries do not count as last contact |
| `kind` | string | met, call, message, email, event or other |
| `people` | ID\[\] | 1 to 50 living people, no duplicates |
| `note` | string, optional | Up to 5,000 characters |

### 6.3 Rules that apply to every record

- **Validation happens once**, in `cleanDraft()` and `cleanInteraction()`. Forms pass raw input; they catch `ValidationError` and show its `message` under the field named in `field`.
- **Empty means absent.** Optional fields that are empty after trimming are omitted from the stored record, never stored as `""`.
- **Unknown fields survive.** `updatePerson()` keeps any field this version does not know, so an older app cannot erase data written by a newer one.
- **Deleting a person** leaves a tombstone, removes them from every history entry (an entry left with nobody becomes a tombstone) and removes links that point to them. All in one change, so one Undo restores all of it.
- **Tombstones expire** 180 days after deletion and are then dropped. A device that stays offline longer than that could bring a deleted person back; this is accepted.

### 6.4 Timestamps

`session.now()` is a hybrid logical clock: `max(Date.now(), highest timestamp seen so far + 1)`. A local edit therefore always beats every record the device has already seen, even when the device’s clock is behind. Always take `ts` from the callback argument of `store.act()`; never call `Date.now()` for a record.

### 6.5 Derived values (never stored)

| Value | Function | Definition |
| --- | --- | --- |
| Last contact | `lastContactMap(data, today)` | Latest history date per person that is not after today |
| Reach out | `dueList(data, today)` | People with a cadence where (last contact, or the day they were added) + cadence is today or earlier, and not snoozed. Most overdue first |
| Birthdays | `upcomingBirthdays(data, today, 30)` | Next occurrence within 30 days; 29 February falls on 28 February in other years |
| Tag list | `tagCounts(data)` | Tags with counts, most used first |
| Connections | `person.links` plus `backlinks(data, id)` | Outgoing links and people who link here |
| Search results | `runQuery(index, query, lastContact)` | Section 12.5 |

### 6.6 Changing the model later

Adding an optional field needs no migration. Any other change raises `SCHEMA` in `model.ts` and adds a step to `migrate()` in `vault.ts`. A reader that meets a higher `schema` than it knows reports “app outdated” and does not write.

## 7. Sync

Sync is one function, `engine.sync()`, built on three GitHub calls and a deterministic merge. It is implemented in `src/lib/sync.ts`, `github.ts` and `merge.ts`, and tested against an in-memory GitHub in `tests/sync.test.ts`.

### 7.1 GitHub API contract

| Call | Request | Answers the client handles |
| --- | --- | --- |
| Check repository | `GET /repos/{owner}/{repo}` | 200 with `private`, `permissions.push`, `size` |
| Read vault | `GET /repos/{owner}/{repo}/contents/vault.json`, `Accept: application/vnd.github.object+json`, optional `If-None-Match` | 200 with `sha`, base64 `content`, `ETag` header; 304 unchanged; 404 missing |
| Read large vault | `GET /repos/{owner}/{repo}/git/blobs/{sha}`, `Accept: application/vnd.github.raw+json` | 200 raw text. Used when `content` comes back empty, which GitHub does above 1 MB |
| Write vault | `PUT /repos/{owner}/{repo}/contents/vault.json` with `{ message, content, sha? }` | 200 or 201 with `content.sha`; 409 or 422 means the `sha` is stale |

Rules the client follows, with the reason for each:

- **Headers.** Only `Authorization: Bearer <token>`, `Accept`, `Content-Type` and `If-None-Match`. GitHub’s CORS preflight allows Authorization, Content-Type and the `If-*` headers; `X-GitHub-Api-Version` is not on the documented list and has broken browser calls before ([github/docs issue 24706](https://github.com/github/docs/issues/24706)). Requests without it use API version 2022-11-28, supported until at least 10 March 2028 ([API versions](https://docs.github.com/en/enterprise-cloud@latest/rest/about-the-rest-api/api-versions)).
- **No HTTP cache.** GitHub answers with `max-age=60`. Every request sets `cache: 'no-store'`, or a device could merge against a minute-old copy.
- **No branch parameter.** Reads and writes use the repository’s default branch.
- **Serial writes.** GitHub asks that contents writes are not made in parallel. `sync()` is single-flight.
- **Missing file.** A 404 from the read call means “no vault yet”. A measured response from the owner’s empty repository: `404 {"message":"This repository is empty."}`.
- **Size.** The contents API serves files up to 100 MB. A vault of 2,000 people is roughly 0.5 MB.
- **Commit message.** `Connect: rev <n>`. Nothing else is ever written to the repository.

### 7.2 What the device remembers

One IndexedDB value, `local`, written atomically by `engine.flush()`:

```ts
interface LocalRecord {
  file: VaultFile;           // the encrypted vault as of the last change
  dirty: boolean;            // holds changes GitHub does not have
  remoteSha: string | null;  // blob SHA of the GitHub version already merged into `file`
  etag: string | null;       // ETag that goes with remoteSha, when known
  lastSyncAt: number | null;
}
```

### 7.3 The algorithm

`sync()` repeats these steps up to 4 times, then fails with `conflict`:

1. `GET` the vault, sending the stored ETag if there is one.
2. Decide which case applies:
   - **Missing**, and this device never synced: push without a SHA (first upload).
   - **Missing**, but this device has synced before: stop with `remote-missing`. Never recreate silently.
   - **Unchanged** (304, or the same SHA): if the device is clean, finish; otherwise push.
   - **Changed**: parse, check `vaultId`, decrypt with the data key, then `session.mergeIn()`. That call is synchronous, so no edit can slip between merge and snapshot. If the merge shows the device holds nothing GitHub lacks, finish; otherwise push.
3. To push: take `rev = baseRev + 1`, encrypt the current state, `PUT` with the SHA from step 1.
4. A 409 or 422 means another device pushed in between: go back to step 1 with a full read.
5. On success record the new SHA, mark clean and `flush()`.
6. If the owner edited while the PUT was in flight, run again so that edit is pushed too.

A remote file that cannot be parsed or decrypted is never overwritten automatically.

### 7.4 Merge rules

- People and history entries merge per record by `id`. The record with the higher `updatedAt` wins whole; fields are not merged.
- Equal timestamps with different content: a tombstone beats a live record, otherwise the record whose canonical JSON sorts higher wins. Every device makes the same choice.
- Key slots and settings are each one unit: the higher `updatedAt` wins.
- Tombstones older than 180 days are dropped from both sides before comparing.
- The merge is commutative and idempotent. `tests/core.test.ts` proves both properties.
- `mergeIn()` reports `localWon` (something must be pushed) and `remoteWon` (the screen must refresh). The session’s `onChange` callback fires when data changes, which updates the `data` signal.

### 7.5 Errors

`sync()` rejects with `SyncError`. The scheduler turns the kind into a state; the interface shows the text in section 12.11.

| Kind | Cause | Retry | Owner action |
| --- | --- | --- | --- |
| `offline` | Fetch failed | On the `online` event and every 60 s | None |
| `rate-limit` | 403 or 429 with rate-limit headers | After the time GitHub gives, 30 s to 15 min | None |
| `server`, `unexpected`, `conflict` | GitHub 5xx, odd status, lost 4 races | After 30 s, 2 min, then every 10 min | None |
| `auth` | 401: token expired or revoked | Never | Paste a new token |
| `forbidden` | 403: token lacks Contents write | Never | Fix the token’s permissions |
| `repo-missing` | 404 on the repository | Never | Check the repository and token |
| `remote-missing` | `vault.json` was deleted | Never | Choose “Upload this device’s copy” |
| `remote-invalid` | File is not a vault this key opens | Never | Choose “Replace GitHub copy with this device’s”, or restore an older commit on GitHub |
| `vault-mismatch` | A different vault is in the repository | Never | Same choices as above |
| `app-outdated` | Written by a newer Connect | Never | Reload to update the app |

“Upload this device’s copy” and “Replace GitHub copy” both call `scheduler.kick({ overwriteRemote: true })`, only after a confirmation dialog.

### 7.6 When sync runs

Implemented in `src/app/scheduler.ts`:

- Right after unlock.
- 2.5 seconds after the last edit, so a burst of edits becomes one commit.
- When the app goes to the background with unsynced edits, and in the background of a lock.
- When the app returns to the foreground, if the last sync is over 60 seconds old.
- Every 5 minutes while visible.
- When the browser reports it is back online.
- When the owner taps “Sync now”.

### 7.7 Repository growth

Every push stores a new copy of the encrypted file, and ciphertext does not compress against earlier versions. At 5 pushes a day and a 100 KB vault, the repository grows about 180 MB a year. Settings shows the repository size from the `size` field of the repository call; section 15.6 describes compacting history when it passes 500 MB.

## 8. Device storage and app state

The interface never touches storage or the network directly. It reads signals from `src/app/store.ts` and calls a small set of functions; this section is their contract.

### 8.1 What is stored on the device

| Where | Key | Content | Sensitive? |
| --- | --- | --- | --- |
| IndexedDB `connect`, store `kv` | `local` | `LocalRecord` (section 7.2): the encrypted vault and sync bookkeeping | Ciphertext |
| IndexedDB `connect`, store `kv` | `device` | `{ v, vaultId, secret, prf, tokenExpiresOn }`. `secret` is the repository owner, name and token, encrypted under the data key. `prf` is the biometric slot or null | Ciphertext, plus an optional date |
| localStorage | `connect.theme` | `system`, `light` or `dark` | No |
| localStorage | `connect.autoLockMin` | `1`, `5`, `15`, `60` or `0` (only when closed) | No |
| localStorage | `connect.sort` | `name`, `added` or `contacted` | No |
| Cache Storage | `connect-<version>` | The built app files | No |

After first setup the app calls `navigator.storage.persist()` so the browser does not evict the database.

### 8.2 Phases

`store.phase` drives the top-level screen. `main.tsx` calls `store.boot()` once.

| Phase | Meaning | Screen |
| --- | --- | --- |
| `boot` | Deciding | Blank paper background, no spinner (it lasts a few milliseconds) |
| `unsupported` | A required browser feature is missing; `store.unsupported` names it | Section 12.1 |
| `other-tab` | Connect is open in another tab or window | Section 12.1, with “Use Connect here” calling `store.takeOver()` |
| `setup` | Nothing on this device | Section 12.2 |
| `locked` | Device copy exists, no key in memory | Section 12.3 |
| `unlocked` | Key and data in memory | Tabs and screens |

Only one tab may be unlocked. `boot()` takes the Web Lock `connect-tab`; a second tab lands in `other-tab`. Taking over steals the lock, and the first tab locks itself and shows `other-tab`.

### 8.3 Entering and leaving the unlocked phase

```ts
// lib/service.ts — each returns an Unlocked, or throws ServiceError / GitHubError / BiometricError
probe(conn)                              // setup step 1: validate token and repository, find an existing vault
createVault(conn, passphrase)            // -> { unlocked, recoveryKey, syncError }
joinVault(conn, probe.remote, secret)    // secret = { passphrase } | { recoveryKey }
unlock(secret)                           // everyday unlock from the device copy; works offline
unlockWithBiometrics()

// app/store.ts
enter(unlocked)   // after any of the above: sets phase 'unlocked', starts the scheduler
lock()            // clears data and key, phase 'locked', route '#/'; pushes pending edits in the background
forgetDevice()    // after service.wipeDevice(): phase 'setup'
```

`lock()` runs when the owner taps Lock, when auto-lock fires, when another tab takes over, and before applying an app update.

**One writer at a time.** `lock()` hands the session to `service.release()`, which lets it finish one last save and push. The next `unlock()` waits for that, 8 seconds at most, and then retires the old engine, so two sessions never write the device copy. Screens need do nothing except this: never keep or reuse an `Unlocked` object after `lock()`; always take the current one from `store.vault()`.

### 8.4 Reading state

| Signal | Type | Use |
| --- | --- | --- |
| `data` | `VaultData` | Raw data; prefer the derived signals below |
| `people` | `Person[]` | Everyone who is not deleted |
| `searchIndex` | `IndexEntry[]` | Input to `runQuery()` |
| `tags` | `[tag, count][]` | Tag pickers and filters |
| `lastContact` | `Map<ID, DateStr>` | “Last contact” lines and the Contacted sort |
| `due`, `birthdays` | lists | Today screen and the tab badge |
| `todayStr` | `YYYY-MM-DD` | Refreshed every minute and on return to the app |
| `toast` | `Toast or null` | Rendered by the one `<ToastHost>` |
| `biometricsOn`, `biometricsPossible`, `tokenExpiresOn` | flags | Lock screen and Settings |
| `scheduler.syncView` | `{ status, error, dirty, lastSyncAt }` | Sync indicator and Settings |
| `swClient.updateReady` | boolean | “Update ready” banner |
| `prefs.theme`, `prefs.autoLockMin`, `prefs.sortKey` | persisted signals | Settings; assigning to `.value` saves |
| `router.route` | `Route` | Which screen is open |

Components read `.value` inside their render function; Preact Signals re-renders them when the value changes.

### 8.5 Changing data

Every change is one call:

```ts
import { act } from '../app/store';
import { deletePerson, createPerson } from '../lib/people';

act((d, ts) => deletePerson(d, id, ts), `Deleted ${name}`);      // second argument adds a toast with Undo

let newId = '';
act((d, ts) => { const r = createPerson(d, draft, ts); newId = r.id; return r.data; });
```

`act()` applies the change, flushes to IndexedDB, schedules a sync and, when given text, shows a 6-second toast whose Undo reverts exactly that change. It rethrows `ValidationError`, so forms wrap the call in `try`/`catch`.

Functions that change key slots or import data work on the session directly (`setPassphrase`, `newRecoveryKey`, `importConnectFile`). After they resolve, call `store.changedOutsideAct()`. After `enableBiometrics`, `disableBiometrics` or `updateToken`, call `store.deviceChanged()`.

### 8.6 Auto-lock and the privacy veil

- The scheduler records the last touch or key press. Every 15 seconds, and whenever the app returns from the background, it locks if the idle time reached `autoLockMin` minutes. Zero disables the timer; closing the app always locks because the key only exists in memory.
- When the page becomes hidden the scheduler adds class `veiled` to `<html>`, which hides the app’s content so the phone’s app switcher does not show names. It is removed on return.
- A reload always lands on the lock screen. No key material is ever written to storage to survive a reload.

### 8.7 Routes

`router.go(hash)` opens a screen, `router.back(fallback)` closes it, `router.go(hash, true)` replaces (tab switches, after saving).

| Hash | Route name | Screen |
| --- | --- | --- |
| `#/` | `people` | People tab |
| `#/today` | `today` | Today tab |
| `#/settings`, `#/settings/<security, sync, data, tags, about>` | `settings` | Settings tab and its sub-pages |
| `#/p/<id>` | `person` | Person |
| `#/new` | `person-new` | Add person |
| `#/p/<id>/edit` | `person-edit` | Edit person |
| `#/entry/new?p=<id>` | `entry-new` | Add history entry, person preselected |
| `#/entry/<id>` | `entry-edit` | Edit history entry |
| `#/import` | `import` | Import |

Routes carry ids only. A route whose id no longer exists shows “This person is no longer here” with a button back to People.

## 9. Project setup

The kit is a working Vite project. This section says what each file is, which ones are finished, and what the executing agent adds.

### 9.1 Versions (pinned exactly in `package.json`, locked in `package-lock.json`)

| Package | Version | Role |
| --- | --- | --- |
| `preact` | 11.3.0 | Rendering |
| `@preact/signals` | 2.12.0 | State |
| `hash-wasm` | 4.13.0 | Argon2id |
| `lucide-preact` | 1.97.0 | Icons, imported one by one so only used icons ship |
| `vite` | 8.4.6 | Dev server and build |
| `typescript` | 7.1.2 | Type-check only (`noEmit`) |
| `vitest` | 5.1.2 | Tests |
| `fake-indexeddb` | 6.2.9 | IndexedDB in tests |
| `sharp` | 0.35.6 | Icon rasterising script |
| `@types/node` | 26.6.12 | Types for the build config |

Node 22.12 or newer. There is no Preact preset plugin: JSX is configured directly in `vite.config.ts` (`oxc.jsx`) and `tsconfig.json` (`jsxImportSource: "preact"`), which keeps the whole dependency tree at 125 packages with a clean audit. Do not upgrade any package during the build; record upgrade wishes in `DECISIONS.md`.

### 9.2 Files

```text
connect/
  index.html                 [kit]   meta tags, manifest link, #app, module script
  package.json, package-lock.json, tsconfig.json, tsconfig.node.json   [kit]
  vite.config.ts             [kit]   base './', JSX, CSP injection, sw.js generation, version constants
  sw.template.js             [kit]   service worker source with __VERSION__ and __ASSETS__ placeholders
  scripts/gen-icons.mjs      [kit]   npm run icons
  public/manifest.webmanifest, public/icons/*   [kit]
  .github/workflows/deploy.yml   [kit]   test, build, publish to Pages on push to main
  src/
    main.tsx                 [replace in M1]
    env.d.ts                 [kit]   __APP_VERSION__, __BUILD_ID__
    lib/                     [kit, tested, do not restructure]
      bytes.ts crypto.ts vault.ts model.ts merge.ts session.ts
      github.ts sync.ts idb.ts service.ts webauthn.ts
      people.ts dates.ts search.ts vcard.ts transfer.ts
    app/                     [kit, verified in headless Chrome]
      store.ts scheduler.ts router.ts prefs.ts platform.ts sw-client.ts
    styles/
      tokens.css base.css    [kit]
      components.css screens.css   [build]
    ui/                      [build]  shared components, section 11.4
      strings.ts             [build]  every user-visible string, section 12
    screens/                 [build]  one file per screen, section 12
  tests/                     [kit]   core.test.ts sync.test.ts app.test.ts fake-github.ts
  DECISIONS.md               [build]
```

### 9.3 Commands

| Command | Result |
| --- | --- |
| `npm ci` | Exact install from the lockfile |
| `npm test` | 65 tests, about 6 seconds |
| `npm run dev` | Dev server on `localhost:5173`. No CSP and no service worker in dev |
| `npm run build` | Type-checks both configs, then writes `dist/` with `sw.js` and the CSP meta tag |
| `npm run preview` | Serves `dist/` on `localhost:4173` with CSP and service worker active |
| `npm run icons` | Rebuilds the PNG icons from `public/icons/icon.svg` |

Crypto and service workers need a secure context. `localhost` counts; a LAN address does not. Test on a phone against the deployed site, not against the dev server.

### 9.4 Build behaviour worth knowing

- **`base: './'`** makes every asset URL relative, so the same build works at `/Connect/` and at a custom domain.
- **CSP** is injected by the `connect-build` plugin at build time only.
- **`assetsInlineLimit: 0`** stops Vite inlining small files as `data:` URLs, which the CSP would block.
- **`__APP_VERSION__`** is the `package.json` version; **`__BUILD_ID__`** is the short Git commit, or `dev`. Settings, About shows both.
- **`sw.js`** is written after the bundle closes: the plugin lists every file in `dist/`, hashes names and contents into a 16-character version, and fills the template.

### 9.5 Service worker behaviour

- Install: precache every built file into the cache `connect-<version>`, bypassing the HTTP cache.
- Fetch: same-origin GET requests under the app’s path are answered from the cache; navigations get the cached `index.html`. Requests to any other origin, including `api.github.com`, are never intercepted.
- A new version installs in the background and waits. `sw-client.ts` then sets `updateReady`; the interface shows a banner, “A new version of Connect is ready”, with a Reload button that calls `store.lock()` and then `applyUpdate()`.
- Activate: delete older `connect-*` caches and claim open pages.
- `checkForUpdate()` runs when the app returns to the foreground, at most once an hour.

### 9.6 `main.tsx` (M1)

In this order:

1. If `window.top !== window.self`, stop: render nothing.
2. Import `tokens.css`, `base.css`, `components.css`, `screens.css`.
3. `applyTheme()` from `prefs.ts`.
4. `render(<App />, document.getElementById('app'))`.
5. `void boot()` from the store, then `void registerServiceWorker()`.

`<App>` switches on `phase.value` (section 8.2). In phase `unlocked` it renders the tab screens, the overlay for the current route, the tab bar, `<ToastHost>` and the update banner.

### 9.7 Deployment

`.github/workflows/deploy.yml` runs on every push to `main`: checkout, Node 22, `npm ci`, `npm test`, `npm run build`, upload `dist`, deploy to Pages. A failing test blocks the deploy. It uses `actions/checkout@v6`, `actions/configure-pages@v5`, `actions/upload-pages-artifact@v4` and `actions/deploy-pages@v4`, the versions in [GitHub’s Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages), plus `actions/setup-node@v6`.

## 10. The kit’s modules

The interface calls the functions below and nothing deeper. Each file’s header comment and JSDoc are the authoritative contract; this is the map.

### 10.1 Called from screens

| Module | Function | Use |
| --- | --- | --- |
| `lib/service.ts` | `probe`, `createVault`, `joinVault` | Setup |
|  | `unlock`, `unlockWithBiometrics` | Lock screen |
|  | `setPassphrase(u, proof, next)` | Change passphrase; `proof` is `{ passphrase }` or `{ recoveryKey }` |
|  | `newRecoveryKey(u, proof)` | Returns the new key to show once |
|  | `enableBiometrics(u, proof)`, `disableBiometrics()` | Settings, Security |
|  | `updateToken(u, token, expiresOn)` | Settings, Sync; validates before saving |
|  | `wipeDevice()` | Settings, “Remove from this device” |
| `lib/github.ts` | `parseRepoRef(text)` | Accepts `owner/repo` or a GitHub URL in the setup form |
| `lib/people.ts` | `createPerson`, `updatePerson`, `patchPerson`, `deletePerson` | Always inside `store.act()` |
|  | `createInteraction`, `updateInteraction`, `deleteInteraction` | History entries |
|  | `renameTag(data, from, to, ts)` | Rename, merge (rename onto an existing tag) or delete (`to = ''`) |
|  | `interactionsFor`, `backlinks`, `normalizeTag`, `LIMITS`, `CADENCES` | Reading and form limits |
| `lib/search.ts` | `runQuery(index, query, lastContact)` | People list |
|  | `sectionLetter`, `initials`, `tintIndex`, `fold` | List sections and monogram tiles |
| `lib/dates.ts` | `today`, `addDays`, `formatPartialDate`, `formatBirthday`, `formatDay`, `relativeDay`, validators | All date display and input |
| `lib/vcard.ts` | `parseVCards(text)`, `isDuplicate(draft, people)`, `toVCard(person)` | Import and “Share contact card” |
| `lib/transfer.ts` | `exportPlain`, `exportEncrypted`, `importConnectFile` | Settings, Data |
| `app/platform.ts` | `saveFile`, `readPickedFile`, `copyText`, `contactHref`, `nextPaint`, `haptic`, `isIOS`, `isStandalone` | Device glue |

Three more helpers: `setTokenExpiry(date)` in `lib/service.ts` stores the optional expiry date after setup; `repoInfo(u)` in the same file returns the repository’s name and size for the Sync page; `formatLongDay(date)` in `lib/dates.ts` gives “Wednesday 30 December” for the Today header.

### 10.2 Errors screens must handle

| Error | Field | Values the interface maps to text |
| --- | --- | --- |
| `ServiceError` | `kind` | `wrong-secret`, `no-device`, `no-biometrics`, `vault-exists`, `repo-public`, `repo-readonly`, `local-corrupt` |
| `GitHubError` | `kind` | `network`, `auth`, `forbidden`, `not-found`, `rate-limit`, `server`, `conflict`, `unexpected` |
| `SyncError` | `kind` | Section 7.5 |
| `BiometricError` | `kind` | `unsupported`, `cancelled`, `no-prf`, `failed` |
| `VaultFormatError` | `kind` | `invalid`, `newer` |
| `ValidationError` | `field`, `message` | `message` is already user-facing English |
| `ImportError` | `kind` | `not-connect`, `other-vault`, `newer`, `unreadable` |

Catch by `instanceof`, switch on `kind`, and take the text from `strings.ts`. Anything else is a bug: show “Something went wrong. Nothing was lost.” and log the error object’s `name` only.

### 10.3 Internal modules (do not call from screens)

`bytes.ts`, `crypto.ts`, `vault.ts`, `merge.ts`, `session.ts`, `sync.ts`, `idb.ts`, `webauthn.ts`. They are reached through `service.ts` and the store. Changing them requires the frozen vectors in `tests/core.test.ts` to keep passing untouched.

## 11. Design system

Connect looks like a pocket address book that feels at home on an iPhone: bottle-green cover, cool paper pages, names set bold, an A to Z thumb index, and the bars, gestures and motion of the phone it runs on. Every value below already exists as a CSS variable in `src/styles/tokens.css`.

### 11.1 Principles

1. **Names are the heroes.** A person’s name is the largest, most characterful thing on any screen it appears on. Everything else is quiet.
2. **Ruled paper, not cards.** Lists are rows divided by hairlines. Boxes with borders and shadows are reserved for things that float: the tab bar, the add button, sheets, dialogs, toasts.
3. **One accent, one signal.** Green means “act”. Brass means “needs attention”: favourites and people who are due. No other decorative colour.
4. **One hand, one thumb.** Primary actions sit in the bottom third. Every target is at least 44 px.
5. **Motion explains.** A screen slides in from where it came and follows the finger that sends it back. Every change of state has a short transition; nothing animates on its own, and nothing loops except the spinner.

### 11.2 Colour

| Token | Light | Dark | Use | Contrast on paper (light / dark) |
| --- | --- | --- | --- | --- |
| `--paper` | `#F5F6F2` | `#0E1512` | App background |  |
| `--surface` | `#FFFFFF` | `#17201C` | Inputs, sheets, dialogs |  |
| `--sunken` | `#ECEEE8` | `#0A100E` | Search field, section headers, pressed rows |  |
| `--line` | `#DDE2DB` | `#2A3630` | Hairlines |  |
| `--line-strong` | `#C3CBC3` | `#3A4841` | Input borders |  |
| `--ink` | `#16201B` | `#E8EDE9` | Text | 15.4 / 15.6 |
| `--ink-2` | `#55615A` | `#9BA8A0` | Secondary text | 6.0 / 7.5 |
| `--ink-3` | `#68736C` | `#7C8A82` | Placeholders, disabled | 4.5 / 5.1 |
| `--primary` | `#1F5C45` | `#7FCDA9` | Buttons, links, active tab | 7.2 / 9.9 |
| `--on-primary` | `#FFFFFF` | `#0E1512` | Text on primary | 7.9 / 9.9 on primary |
| `--primary-tint` | `#E3EEE8` | `#1D3A2E` | Selected chips, banners |  |
| `--brass` | `#8A6412` | `#E3B95B` | “Due” text, star outline | 5.0 / 10.0 |
| `--brass-fill` | `#E3B95B` | `#E3B95B` | Filled star, due dot. Never text on paper |  |
| `--danger` | `#B3261E` | `#F2867E` | Destructive actions, errors | 6.0 / 7.5 |

Monogram tiles use eight tint pairs, `--tint-0-bg` and `--tint-0-fg` through `--tint-7-*`, chosen by `tintIndex(person.id)`. Every pair has a contrast of at least 6.3.

The theme follows the system unless `prefs.theme` forces `light` or `dark`, which sets `data-theme` on `<html>`.

### 11.3 Type

One family: the platform’s system font, so the app feels native and costs no bytes. Names and titles carry the `.name` class, which sets weight 600 and slightly tighter letter spacing. (Version 1.0 set them in a serif, Newsreader. The owner found it too much and it was removed.)

| Role | Size / line height | Weight |
| --- | --- | --- |
| Large title of a tab, name on the person screen | 34 / 39 px (`--text-2xl`) | 700 |
| Title on setup and lock | 28 / 32 px (`--text-xl`) | 600 |
| Empty-state title | 20 / 24 px (`--text-lg`) | 600 |
| Name in a list row, small title in a header | 17 / 22 px (`--text-md`) | 600 |
| Body, inputs, buttons | 17 / 24 px (`--text-md`) | 400; buttons 600 |
| Secondary line, chips | 15 / 20 px (`--text-sm`) | 400 |
| Labels, captions, tab labels, segments | 13 / 16 px (`--text-xs`) | 600 for labels, 400 for captions |

Sentence case everywhere. No all-caps labels, no letter-spaced text. Join two facts with words, not symbols: “Designer at Acme”, “Met in Lisbon, May 2024”.

### 11.4 Shape, space, elevation

- Spacing uses `--s1` to `--s12` (4 to 48 px). Screen side padding is 16 px. Rows are at least 64 px tall; form fields are 48 px.
- Radii carry meaning: 10 px for controls and small monograms, 18 px for the large monogram, 20 px for the top of sheets, full pill for chips, the search field, icon buttons, the tab bar, the add button and toasts.
- Two shadows only: `--shadow-float` (tab bar, add button, toast, dialog) and `--shadow-sheet`.
- Glass: the header and the stuck search field use `--glass-bar` (paper at 80%) over a 20 px backdrop blur once content is under them; the tab bar uses `--glass-float` (surface at 72%) with a `--glass-line` edge. Content scrolls under all three.
- Layers, low to high: header 5 (inside its screen), fade behind the dock 9, dock (tab bar and add button) 10, shade over a covered screen 25, overlay screens 30, scrim and sheets 40, dialogs 50, toast 60.
- Content is capped at 640 px wide and centred; on a laptop the paper background fills the rest.
- Respect the safe areas with `--safe-top` and `--safe-bottom` on the header, dock and sheets. The dock floats `--dock-bottom` above the bottom edge: 12 px, or the bottom safe area less 10 px where that is more.

### 11.5 Shared components (`src/ui/`)

| Component | Specification |
| --- | --- |
| `Monogram` | Square tile, 40 px (radius 10) or 72 px (radius 18). Background and letter colour from the tint pair. Letters from `initials(name)`, `.name` class, 17 or 30 px |
| `PersonRow` | Monogram 40, then name (17 px 600, one line, ellipsis) over a secondary line in `--ink-2` (one line, ellipsis). A filled brass star at the right when favourite. Hairline below, inset 72 px from the left. Pressed state: `--sunken` background at once, fading back over `--t-press` on release. `content-visibility: auto; contain-intrinsic-size: auto 64px` |
| `ScreenHeader` | 52 px plus top safe area, floating over the scroll area: clear at rest, `--glass-bar` with a hairline once content is under it. Back chevron left on pushed screens, a small centred title (17 px 600), actions right. With `collapse` the small title is hidden until the screen’s large title has scrolled under the header, then fades in. `below` pins a strip under the bar (the banner). The screen element carries `screen-nav` and the ref from `useNav()`, which measures the header into `--head-h` and sets `data-nav` to `top`, `scrolled` or `collapsed` |
| `LargeTitle` | First thing in a tab’s scroll area: the tab’s name at 34 px 700. It is the screen’s `h1` and scrolls away with the content |
| `ModalHeader` | “Cancel” left (quiet text button), title centred 17 px 600, “Save” right (primary text button, disabled until the form is valid and changed) |
| `TabBar` | A floating capsule, at least 60 px tall, `--glass-float` over a 24 px backdrop blur, `--glass-line` edge, `--shadow-float`. Three equal items: icon 24 over label 13 (capped at 15 px however large the text setting). Active item in `--primary` with label weight 600, on a `--primary-tint` pill that slides from tab to tab. Rendered by `Dock` |
| `AddButton` | 60 px circle beside the tab bar, 8 px to its right, `--primary` background, plus icon 26 in `--on-primary`, `--shadow-float`. `aria-label="Add person"`. On Settings it folds to nothing and the tab bar takes the full width. Rendered by `Dock`, with a fade of paper behind both so rows do not collide with them |
| `SearchField` | 44 px, `--sunken` background, full pill, search icon 18 at left, clear button at right when not empty. `type="search"`, `enterkeyhint="search"`, `autocapitalize="off"` |
| `Chip` | 32 px pill, 15 px text. Filter chip: `--sunken`; selected: `--primary-tint` background, `--primary` text, check icon 16. Tag chip in forms adds a remove button |
| `Button` | 48 px, radius 10, weight 600. `primary` (filled), `secondary` (1 px `--line-strong` border), `quiet` (text only, `--primary`), `danger` (text only, `--danger`). Busy state: spinner replaces the label, `aria-busy="true"`, disabled |
| `IconButton` | 44 px round target, icon 22, always with `aria-label`. Pressed: `--sunken` and 92% size |
| `Field` | Label above (13 px 600 `--ink-2`), control 48 px on `--surface` with 1 px `--line-strong` border, radius 10. Focus: 2 px `--primary` border. Error: `--danger` border and a 13 px message below, linked with `aria-describedby` |
| `TextArea` | Same frame as `Field`; grows with content from 3 to 12 lines, then scrolls |
| `DateParts` | Three native selects in one row: Day, Month, Year. Any may stay on a dash. Produces `YYYY`, `YYYY-MM`, `YYYY-MM-DD`, or `--MM-DD` in birthday mode |
| `TagInput` | Chips for chosen tags, then a text input. Enter, comma or blur adds the tag through `normalizeTag`. Below it, up to 8 suggestion chips from `store.tags` filtered by what is typed |
| `Sheet` | Bottom sheet over a scrim: `--surface`, top radius 20, a 36 × 5 px grabber, a list of 52 px action rows (icon 22, label 17), Cancel last. Closes on scrim tap, Escape, Back, or by dragging it down: past 35% of its height or with a flick it goes, otherwise it settles back. A drag that starts on the rows moves the sheet only when they are scrolled to the top |
| `Dialog` | Centred, max 320 px, radius 20, title 17 px 600, body 15 px, two buttons side by side with the safe choice on the left. Focus is trapped; Escape cancels |
| `ToastHost` | One toast at a time, centred, 12 px above the dock. `--ink` background, `--paper` text, full pill, optional action in `--primary-tint`. `role="status"` |
| `Banner` | Full-width strip pinned under the header bar (its `below`): `--primary-tint` background, 15 px text, one quiet action button. Error variant uses `--danger-tint` |
| `SyncIndicator` | Icon button in the People header reflecting `syncView.status`; section 12.11 |
| `EmptyState` | Centred in the scroll area: icon 40 in `--ink-3`, title in `.name` 20 px, one sentence in `--ink-2`, one primary button |
| `Spinner` | 20 px ring, 2 px stroke in the current text colour, one rotation per 0.8 s |

### 11.6 Icons

Import each icon by name from `lucide-preact`, 1.75 px stroke, size as specified by the component. Brand logos are not in the library, so social kinds use neutral icons.

| Use | Icon |
| --- | --- |
| Tabs | `Users`, `Sun`, `Settings` |
| Add, close, back, more | `Plus`, `X`, `ChevronLeft`, `Ellipsis` |
| Search, filter, sort | `Search`, `ListFilter`, `ArrowUpDown` |
| Favourite | `Star` (filled with `--brass-fill` when on) |
| Contact kinds | phone `Phone`; email `Mail`; whatsapp, telegram, signal `MessageCircle`; linkedin, instagram, x `AtSign`; website `Globe`; address `MapPin`; other `Link` |
| History kinds | met `Handshake`; call `Phone`; message `MessageCircle`; email `Mail`; event `Ticket`; other `Clock` |
| Person facts | company `Building2`; location `MapPin`; birthday `Cake`; met `Handshake`; notes `StickyNote`; tags `Tag`; connections `Link2`; stay in touch `CalendarCheck` |
| Sync | `CloudCheck`, `RefreshCw`, `CloudOff`, `CloudAlert` |
| Security | `Lock`, `Fingerprint`, `KeyRound`, `ShieldCheck`, `Eye`, `EyeOff` |
| Actions | `Pencil`, `Trash2`, `Copy`, `Share2`, `Download`, `Upload`, `Undo2`, `Check` |

### 11.7 Motion

Durations and curves are tokens: `--t-screen` 380 ms, `--t-sheet` 340 ms, `--t-press` 320 ms, `--t-state` 200 ms, `--t-fast` 120 ms; `--ease` (fast start, long settle) for anything that travels, `--ease-pop` (slight overshoot) for small things that land.

| Event | Motion |
| --- | --- |
| Pushed screen opens (person, settings page) | Slides in from the right over `--t-screen`. The screen beneath moves 28% to the left and dims (`--under-dim`). Closing reverses both |
| Back swipe | A touch that starts within 24 px of the left edge of a pushed screen drags it; the screen beneath slides back and brightens in step. Released past half the width, or with a flick, the screen closes; otherwise it settles back. The app takes that touch itself so that iOS does not also run its own back swipe |
| Modal form opens | Slides up from the bottom over `--t-sheet`. The screen beneath steps back to 96% and dims |
| Sheet opens, closes | Slides up over `--t-sheet` while the scrim fades in; slides down over 240 ms while the scrim fades out. Follows the finger when dragged |
| Dialog opens, closes | Fades in from 108% size; fades out to 96% |
| Toast | Rises 16 px and fades in with `--ease-pop`; sinks and fades out |
| Large title scrolls away | The small title in the header fades and rises in over `--t-state`; the header (and on People the stuck search field) turns to glass |
| Tab changes | The selection pill slides to the new tab with `--ease-pop`; the incoming tab fades in from 98.5% over `--t-state`. The add button folds away on Settings |
| Press | Rows and quiet buttons: `--sunken` at once, fading back over `--t-press`. Filled and round buttons, chips and tab icons also shrink a few percent and spring back |
| Chip, switch, checkbox, segment, star | Colours cross-fade over `--t-state`. The check of a chip, checkbox or sheet row pops in; the switch knob stretches while pressed and slides with `--ease-pop`; the segmented control’s thumb slides; a star just turned on pops |
| Banner, form error, empty state, setup step, lock screen | Banner unfolds; the others rise 8 px and fade in |
| Unlock | The tabs fade in over `--t-sheet` |
| Wrong passphrase | The field shakes 6 px, three times, over 300 ms |
| Not animated | Rows entering, leaving or reordering in a list (search must stay under 50 ms with 2,000 people), the history note’s “show more”, theme changes, and the privacy veil, which must be instant |

Closing a sheet, dialog or toast does not wait for its exit: `useExit` in `layers.tsx` leaves a lifeless copy behind for 260 ms and animates that, so Back, focus and navigation are exactly as fast as without it. No copy is left when the app locks or is veiled.

`prefers-reduced-motion` removes all of it, drags included (a released drag jumps to its end); `base.css` already handles this globally. Glass falls back to the plain bar colour where `backdrop-filter` is missing.

### 11.8 Accessibility

- Every interactive element is a real `<button>`, `<a>` or form control with a visible focus ring (in `base.css`).
- Opening an overlay moves focus to its first field or its heading; closing returns focus to the control that opened it.
- Sizes are in `rem`. The layout must hold at 200% text size: rows grow taller, nothing is clipped.
- Status changes (toast, sync state, form errors) are announced with `role="status"` or `aria-live="polite"`.
- Colour never carries meaning alone: “due” has text, favourites have a star shape, errors have words.
- Keyboard on a laptop: `/` focuses search, `n` opens Add person, `Esc` closes the top overlay, `Ctrl` or `Cmd` + `L` locks.

## 12. Screens and flows

Every screen, state and sentence the owner can meet. Quoted text is final copy; put it in `src/ui/strings.ts`. `{braces}` mark values filled in at run time.

### 12.1 Blocking screens

Both are centred on paper, with the app mark (64 px) above a `.name` title.

| Phase | Title | Body | Button |
| --- | --- | --- | --- |
| `unsupported` | “Connect can’t run in this browser” | “It needs {feature}. Update your browser, or open Connect in a current Safari, Chrome, Edge or Firefox.” | None |
| `other-tab` | “Connect is open in another tab” | “To protect your data, only one tab can be unlocked at a time.” | “Use Connect here” |

### 12.2 Setup (phase `setup`)

One screen that moves through steps. A back chevron returns to the previous step; nothing is stored until step 2 succeeds.

**Step 0, iPhone and iPad only, when `isIOS() && !isStandalone()`.** Title “Add Connect to your Home Screen first”. Body: “On iPhone, the installed app keeps its own storage. Set Connect up from the Home Screen icon so your setup stays put.” Numbered steps: “Tap the Share button.” “Choose Add to Home Screen.” “Open Connect from the new icon.” Quiet link: “Continue in the browser instead”.

**Step 1, “Connect your storage”.** Intro: “Connect keeps your data encrypted in a private GitHub repository that only you control.”

| Field | Details |
| --- | --- |
| “Repository” | Placeholder `username/repository`. Helper: “The private repository that will hold your vault.” Parsed with `parseRepoRef` |
| “Access token” | Helper: “A fine-grained token with read and write access to Contents, for this repository only.” Quiet button under it: “Create a token on GitHub”, opening the URL from section 4.1 in a new tab |
| “Token expires on” | Optional native date input. Helper: “Optional. Connect reminds you two weeks before.” |

Primary button “Check connection” runs `probe()`. On success go to step 2a when `remote` is null, else 2b.

| Failure | Message under the form |
| --- | --- |
| Repository text does not parse | “Enter it as username/repository.” |
| `auth` | “GitHub rejected this token. Check that you copied all of it.” |
| `not-found` | “Repository not found. Check the name, and that the token includes this repository.” |
| `repo-public` | “This repository is public. Connect only stores data in private repositories.” |
| `repo-readonly`, `forbidden` | “This token can read but not write. Give it Contents: Read and write.” |
| `network` | “Can’t reach GitHub. Check your connection and try again.” |
| `rate-limit`, `server` | “GitHub is busy. Try again in a minute.” |
| `VaultFormatError` `newer` | “This vault was made by a newer version of Connect. Reload the page to update.” |
| `VaultFormatError` `invalid` | “There is a vault.json in this repository, but it is not a Connect vault.” |

**Step 2a, “Choose a passphrase”** (new vault). Body: “Your passphrase encrypts everything. Connect cannot reset it, and nobody can read your data without it.” Fields “Passphrase” and “Repeat passphrase”, each with a show/hide eye. Strength line under the first field:

| Length | Line | Allowed? |
| --- | --- | --- |
| Under 12 | “Use at least 12 characters.” | No |
| 12 to 17 | “Okay. Longer is stronger: four or five random words work well.” | Yes |
| 18 or more | “Strong.” | Yes |

Mismatch: “The two passphrases don’t match.” Primary “Create vault”: show the busy state, `await nextPaint()`, then `createVault()`. Keep the passphrase in component state until setup ends, for step 4.

**Step 2b, “Unlock your vault”** (vault found). Body: “Found your vault in {owner}/{repo}.” Field “Passphrase”, primary “Unlock” calling `joinVault(conn, remote, { passphrase })`. Wrong: “That passphrase doesn’t open this vault.” Quiet link “Use my recovery key instead” swaps the field for “Recovery key” (multi-line, `autocapitalize="characters"`, `autocorrect="off"`). Wrong: “That recovery key doesn’t open this vault.” After a recovery-key unlock, require a new passphrase (the two fields from 2a, title “Choose a new passphrase”) and call `setPassphrase(u, { recoveryKey }, next)` before `store.enter(u)`; the first sync after entering uploads the new slot. Skip step 3.

**Step 3, “Save your recovery key”** (new vault only). Body: “If you forget your passphrase, this key is the only other way in. Print it, or keep it in a password manager.” The key in `ui-monospace` 17 px, four groups per line. Buttons “Copy” (toast “Copied”) and “Save as file” (`connect-recovery-key.txt`). Checkbox “I have saved my recovery key”; primary “Continue” stays disabled until it is ticked. When `syncError` is set, show a banner: “Your vault is ready on this device. It uploads as soon as GitHub is reachable.”

**Step 4, “Unlock faster”** (only when `biometricsPossible`). Body: “Use Face ID or your fingerprint instead of typing your passphrase on this device.” Primary “Turn on” calls `enableBiometrics(u, { passphrase })`; quiet “Not now”. On `no-prf` or `unsupported`: “Biometric unlock isn’t available with this device’s password manager. You can try again in Settings.” On `cancelled`: stay on the step.

Then `store.enter(unlocked)`. The People tab opens on its empty state.

### 12.3 Lock screen (phase `locked`)

```text

            ( app mark, 64 )
               Connect                 .name, 28

   [ Passphrase                  (eye) ]
   [             Unlock                ]   primary
   [ Unlock with Face ID or fingerprint ]   secondary, only if biometricsOn

          Forgot your passphrase?           quiet

```

- The block sits at 38% of the screen height so the keyboard does not cover it.
- Focus the passphrase field on load only when `biometricsOn` is false, so the keyboard does not hide the biometric button.
- “Unlock”: busy state, `await nextPaint()`, `unlock({ passphrase })`, `enter()`. Enter key submits.
- `wrong-secret`: shake the field, clear it, show “Wrong passphrase.” After 5 wrong tries in a row, disable the button for 5 seconds each time.
- Biometric button: `unlockWithBiometrics()`. `cancelled`: no message. Any other failure: “That didn’t work. Enter your passphrase instead.” After 3 failures hide the button until the next launch.
- `local-corrupt`: replace the form with “This device’s copy is damaged. Remove it and set up again; your vault on GitHub is not affected.” and a danger button “Remove from this device”.
- “Forgot your passphrase?” opens a form: “Recovery key”, “New passphrase”, “Repeat new passphrase”, primary “Reset passphrase”. In order: `u = await unlock({ recoveryKey })`, `await setPassphrase(u, { recoveryKey }, next)`, `enter(u)`, then a toast “Passphrase changed”. Entering starts a sync that uploads the new slot. Below the form, a quiet danger link “Remove Connect from this device” (same dialog as section 12.12).
- The lock screen works offline.

### 12.4 People tab (`#/`)

```text
+----------------------------------------+
|                           (sync) (sort)|  ScreenHeader (small "People" fades in on scroll)
| People                                 |  LargeTitle, scrolls away
| ( (search)  Search 214 people        ) |  SearchField  \ scroll up with the title,
| (Favourites) (berlin) (climbing) (More)|  chips        / then stick under the header
|----------------------------------------|
| A                                      |  sticky section header
| [AB] Anna Berg                     (*) |  PersonRow
|      Climbing coach at Boulderwelt     | A
| [AL] Ada Lovelace                      | B
|      Met at the Analytical Engine meetup| C
| B                                      | .
| [BS] Bob Stone                         | .
|  (  People    Today    Settings  ) (+) |  Dock: TabBar and AddButton, floating over the list
+----------------------------------------+
```

- **Header.** Title “People”. `SyncIndicator`, then a sort button opening a sheet “Sort by”: “Name”, “Recently added”, “Recently contacted”. The current choice has a check; choosing sets `prefs.sortKey`.
- **Search.** Placeholder “Search {n} people”. Results update on every keystroke with `runQuery()`.
- **Chips.** “Favourites” first, then the 12 most used tags, then “More” opening a sheet with every tag and its count. Several selected tags narrow the list to people who have all of them.
- **Sections and index.** With sort “Name” and an empty search box, group rows under sticky letters from `sectionLetter()`. When there are 30 or more people, show the index rail: a 24 px strip on the right edge, from just below the search field and chips to just above the dock, listing the letters present, 13 px, weight 600, in `--primary`. Touching or dragging along it scrolls to that letter, shows the letter in a 56 px bubble beside the finger and calls `haptic()` on each change.
- **Second line of a row**, first that applies: “{role} at {company}”, or the one that exists; else the first line of how you met; else “Met in {place}”; else the first three tags joined with commas; else no second line (the name centres vertically). With sort “Recently contacted” the second line is “Last contact {relativeDay}” or “No contact yet”; with “Recently added” it is “Added {relativeDay}”.
- **End of list.** A centred caption “{n} people”.
- **Scrolling.** The list is its own scroll container and stays mounted while a person screen is open, so the position survives going back.
- **Empty vault.** `EmptyState`: icon `Users`, title “Nobody here yet”, text “Add the first person you want to remember.”, button “Add person”, and a quiet link “Import contacts from a file” to `#/import`.
- **No matches.** Title “No matches”, text “Nothing matches "{query}".”, button “Add "{query}" as a new person” opening `#/new` with the name filled in.

Search text, selected chips and the seed name for a new person live in `src/ui/ui-state.ts` as signals, and reset whenever `phase` leaves `unlocked`.

### 12.5 Search rules (already implemented in `runQuery`)

- Matching ignores case, accents and ligatures: “muller” finds “Müller”, “strasse” finds “Straße”.
- Every word typed must match somewhere: name, nickname, company, role, location, how you met, notes, tags, contact values.
- A word starting with `#` matches tags only.
- Three or more digits match inside phone numbers, ignoring spaces and punctuation.
- Ranking: name starts with the word, then any name word starts with it, then name contains it, then nickname, company or role, then anything else. Ties sort by name.

### 12.6 Add person (`#/new`)

A full-screen form that slides up. Header: “Cancel”, “New person”, “Save”. It is built for capture within seconds of meeting someone.

| Field | Details |
| --- | --- |
| “Name” | Focused on open. `autocapitalize="words"`, `enterkeyhint="next"`. Required |
| “How you met” | Two-line text area. Placeholder “Lisbon design meetup, introduced by Sam”. Stored as `met.context` |
| “Met on” | A line reading “Today, {formatDay}” with a quiet “Change” button that reveals `DateParts`. All dashes means no date. Defaults to today |
| “Tags” | `TagInput` |
| “Note” | Text area. Stored as `notes` |

- While typing a name that already exists (compare with `fold`), show under the field: “You already have {name}.” with a quiet “Open” link. It does not block saving.
- “Save” runs one `act()` that creates the person and, when the met date is a full day, a history entry of kind `met` on that date. Then `back()` and a toast “Added {name}” with Undo, which removes both.
- Under the fields, a quiet button “Save and add details” saves the same way, then replaces the route with `#/p/{id}/edit`.
- “Cancel” with anything typed asks: “Discard this person?” with “Keep editing” and “Discard”.

### 12.7 Person (`#/p/{id}`)

```text
+----------------------------------------+
| (back)               (star) (edit) (more)|
|                                        |
|  [ AL ]                                |  Monogram 72
|  Ada Lovelace                          |  .name 34
|  Mathematician at Analytical Engines   |  17, ink-2
|  London                                |  15, ink-2
|                                        |
|  (Call)   (Message)   (Email)          |  quick actions
|----------------------------------------|
|  How you met                           |  label 13/600, ink-2
|  May 2024 in Lisbon                    |
|  Lisbon design meetup, introduced ...  |
|----------------------------------------|
|  Stay in touch                         |
|  Every 3 months                        |
|  Overdue by 12 days                    |  brass
|  [ Add history entry ] [ Snooze a week ]|
|----------------------------------------|
|  Contact / Tags / Notes / Birthday /   |
|  Connections / History ...             |
+----------------------------------------+
```

**Header.** Back; star toggling `patchPerson(favorite)` with no toast; pencil opening the edit form; a more button opening a sheet with “Share contact card” (`toVCard`, saved as `{name}.vcf`, type `text/vcard`) and “Delete person” in `--danger`.

**Identity block.** Monogram 72, the name, then up to three quiet lines: “{role} at {company}”; “Known as {nickname}”; the location.

**Quick actions.** One round 48 px button per available action, at most four, in this order: “Call” (first phone, `tel:`), “Message” (first phone, `sms:`), “Email” (first email), “WhatsApp” (first WhatsApp entry). The row is omitted when none apply.

**Sections**, in this order. A section with nothing to show is omitted, except Stay in touch and History.

| Section | Content |
| --- | --- |
| “How you met” | One sentence: “{date} in {place}”, using whichever parts exist. The context text below. If a link of kind introduced-by exists: “Introduced by {name}”, linking to that person |
| “Stay in touch” | With a cadence: its label, then “Last contact {relativeDay}” or “No contact yet”, then in `--brass` “Due today” or “Overdue by {n} days” when due. Buttons “Add history entry” and “Snooze a week” (sets `snoozeUntil` to today + 7; toast “Snoozed until {day}” with Undo). Without a cadence: a quiet button “Remind me to stay in touch” opening a sheet of cadences |
| “Contact” | One row per method: icon, value, label. Tapping the row opens `contactHref()` when it returns a link. A copy button on the right; toast “Copied” |
| “Tags” | Chips. Tapping one returns to People filtered by that tag |
| “Notes” | Plain text with line breaks kept (`white-space: pre-wrap`). Links are not made clickable |
| “Birthday” | `formatBirthday()`. Within 30 days add “, {relativeDay}” and “, turns {n}” when the year is known |
| “Connections” | Rows of monogram, name and relation. Outgoing links show the kind label; incoming links of kind introduced-by show “Met through {this person’s first name}”. Quiet button “Add connection”: choose a kind, then a person from a searchable picker |
| “History” | Secondary button “Add history entry”. Then entries, newest first: kind icon, “{kind label}, {formatDay}”, “with {other names}” when shared, and the note clamped to four lines (tap to expand). A pencil on the row opens the entry form. Empty: “No history yet. Add an entry after you meet, call or write.” |

Footer caption: “Added {date}. Last edited {relativeDay}.”

**Delete.** Dialog “Delete {name}?” with body “Their history entries and connections are removed too. You can undo this for a few seconds.” Buttons “Cancel” and “Delete”. Then `act(deletePerson, "Deleted {name}")` and `back()`.

Labels: cadences are “Every 2 weeks”, “Every month”, “Every 3 months”, “Every 6 months”, “Every year”, “Off”. History kinds are “Met up”, “Call”, “Message”, “Email”, “Event”, “Other”. Link kinds are “Introduced by”, “Partner”, “Family”, “Friend”, “Colleague”, “Other”. Contact kinds are “Phone”, “Email”, “WhatsApp”, “Telegram”, “Signal”, “LinkedIn”, “Instagram”, “X”, “Website”, “Address”, “Other”.

### 12.8 Edit person (`#/p/{id}/edit`)

Full-screen form: “Cancel”, “Edit person”, “Save”. Groups, each under a 13 px label:

| Group | Fields |
| --- | --- |
| “Name” | “Name” (required), “Nickname” |
| “Work” | “Company”, “Role” |
| “Place” | “Lives in” (`location`) |
| “How you met” | `DateParts` “When”, “Where” (`met.place`), “Story” (`met.context`, text area) |
| “Contact” | Repeating rows: kind select, value, optional label, remove button. Button “Add contact method”. Value input type: `tel` for phone and WhatsApp, `email` for email, otherwise text with `inputmode="url"` and `autocapitalize="off"` |
| “Tags” | `TagInput` |
| “Birthday” | `DateParts` in birthday mode (year optional) |
| “Stay in touch” | Select: “Off” plus the five cadences |
| “Notes” | Text area |
| “Connections” | Existing links with remove buttons; “Add connection” |

- The form state starts as a copy of the person. “Save” is enabled once something differs.
- “Save” runs `act((d, ts) => updatePerson(d, id, draft, ts))`, then `back()` and a toast “Saved”.
- On `ValidationError`, show its message under the named field and scroll that field into view.
- Leaving with unsaved changes (Cancel, Back, Escape) asks “Discard your changes?” with “Keep editing” and “Discard”.
- At the very bottom: a danger button “Delete person”, same dialog as section 12.7.

### 12.9 History entry (`#/entry/new?p={id}` and `#/entry/{id}`)

Full-screen form: “Cancel”, “New entry” or “Edit entry”, “Save”.

| Field | Details |
| --- | --- |
| Kind | Six chips, one selected. Default “Met up” |
| “Date” | Native `<input type="date">`, default today |
| “People” | Chips for the chosen people; “Add people” opens a searchable multi-select sheet. Starts with the person from the route. At least one |
| “Note” | Text area, focused on open |

- “Save”: `createInteraction` or `updateInteraction` inside `act()`, then `back()`. Toast “Entry added” with Undo, or “Saved”.
- In edit mode, a danger button “Delete entry” runs `act(deleteInteraction, "Entry deleted")` without a dialog, because Undo covers it.

### 12.10 Today tab (`#/today`)

Title “Today”, with the date under it in `--ink-2`: “Wednesday 30 December”. Sections with nothing to show are omitted.

| Section | Rows |
| --- | --- |
| “Reach out” | From `store.due`. `PersonRow` whose second line, in `--brass`, reads “Due today” or “Overdue by {n} days”, followed in `--ink-2` by “Last contact {relativeDay}” or “No contact yet”. A check button at the right opens the history form with that person preselected |
| “Birthdays” | From `store.birthdays`. Second line: “Today”, “Tomorrow” or “{formatDay}, in {n} days”, plus “, turns {n}” when known |
| “Recently added” | The 5 newest people added in the last 30 days. Second line: “Added {relativeDay}” |

- All sections empty: `EmptyState` with icon `Sun`, title “All caught up”, text “People you want to stay in touch with appear here when it’s time. Set a reminder on anyone’s page.”
- The Today tab icon carries an 8 px `--brass-fill` dot when someone is due or has a birthday today. Its accessible name becomes “Today, {n} to reach out to”.
- The add button is shown on this tab too.

### 12.11 Sync indicator, banners and sync messages

**Indicator** (People header; tapping it opens `#/settings/sync`):

| `syncView` | Icon | Accessible name |
| --- | --- | --- |
| `idle`, not dirty | `CloudCheck` in `--ink-3` | “Synced” |
| `syncing`, or `idle` and dirty | `RefreshCw`, rotating while `syncing` | “Syncing” |
| `offline` | `CloudOff` in `--ink-2` | “Offline. Changes are saved on this device.” |
| `error` | `CloudAlert` in `--danger` | “Sync needs attention” |

**Banners** appear under the header of People and Today. Show only the first that applies:

| Condition | Text | Action |
| --- | --- | --- |
| `updateReady` | “A new version of Connect is ready.” | “Reload” |
| `syncView.status === 'error'` with an owner-action kind | The title from the table below | “Fix”, opening `#/settings/sync` |
| `tokenExpiresOn` within 14 days | “Your GitHub token expires on {date}.” | “Replace”, opening `#/settings/sync` |

**Messages on the Sync page**, by `syncView.error`:

| Kind | Title | Body | Button |
| --- | --- | --- | --- |
| `auth` | “GitHub no longer accepts this token” | “It may have expired or been revoked. Create a new one and paste it here. Your data is safe on this device.” | “Replace token” |
| `forbidden` | “This token can’t write to the repository” | “Give it Contents: Read and write, or create a new token.” | “Replace token” |
| `repo-missing` | “Repository not found” | “{owner}/{repo} is missing, or this token no longer includes it.” | “Replace token” |
| `remote-missing` | “The vault file is gone from GitHub” | “vault.json was deleted from {owner}/{repo}. This device still has everything.” | “Upload this device’s copy” |
| `remote-invalid` | “The file on GitHub can’t be read” | “vault.json is damaged or was replaced. You can restore an earlier version on GitHub, or overwrite it with this device’s copy.” | “Replace GitHub copy” |
| `vault-mismatch` | “GitHub holds a different vault” | “The repository contains a vault that is not this one.” | “Replace GitHub copy” |
| `app-outdated` | “Update Connect to keep syncing” | “Another device uses a newer version.” | “Reload” |
| `rate-limit`, `server`, `conflict`, `unexpected` | “GitHub is not responding as expected” | “Connect will try again shortly. Changes are saved on this device.” | “Try now” |

“Upload this device’s copy” and “Replace GitHub copy” first show a dialog: “Replace the copy on GitHub?” with body “The current file on GitHub will be overwritten by this device’s data. Earlier versions stay in the repository’s history.” Buttons “Cancel” and “Replace”.

### 12.12 Settings (`#/settings`)

The root is a list of rows, each 56 px with icon, label and either a value or a chevron.

| Row | Opens |
| --- | --- |
| “Sync”, value “Synced {time ago}”, “Offline” or “Needs attention” | Sync page |
| “Security” | Security page |
| “Your data” | Data page |
| “Tags” | Tags page |
| “Appearance” | Inline three-way control: “System”, “Light”, “Dark” |
| “About” | About page |
| “Lock now” | Calls `store.lock()` |

**Sync page.**

- Status line: “Synced {time ago}”, “Syncing”, “Offline. Changes are saved on this device and upload when you are back online.” or the error block from section 12.11.
- “Repository”: {owner}/{repo}, from `vault().connection`. “Repository size”: from `repoInfo(vault())`, shown as “{n} MB”; above 500 MB add “Consider compacting its history; see the README.”
- Button “Sync now” calls `scheduler.kick()`.
- “Replace access token”: a form with “New token” and optional “Expires on”, button “Save token” calling `updateToken()`, then `deviceChanged()`, `kick()` and a toast “Token replaced”. Errors use the step 1 messages from section 12.2.

**Security page.**

- “Lock automatically”: select with “After 1 minute”, “After 5 minutes”, “After 15 minutes”, “After 1 hour”, “Only when I close the app”. Bound to `prefs.autoLockMin`.
- “Unlock with Face ID or fingerprint”: a switch, shown only when `biometricsPossible`. Turning it on opens a dialog asking for the passphrase, then `enableBiometrics()`. Turning it off calls `disableBiometrics()` and shows “Turned off. You can delete the ‘Connect vault’ passkey in your phone’s password settings.” Both end with `deviceChanged()`.
- “Change passphrase”: fields “Current passphrase”, “New passphrase”, “Repeat new passphrase” with the rules of step 2a. `setPassphrase(u, { passphrase: current }, next)`, `changedOutsideAct()`, toast “Passphrase changed”. Note under the form: “Other devices will ask for the new passphrase after their next sync.”
- “Recovery key”: button “Make a new recovery key”. Dialog asks for the passphrase and warns “Your old recovery key stops working.” Then `newRecoveryKey()`, `changedOutsideAct()`, and the step 3 screen from setup.

**Your data page.**

- “Import” opens `#/import`.
- “Export encrypted backup”: `exportEncrypted()` saved as `connect-backup-{YYYY-MM-DD}.json`. Caption: “Opens only with your passphrase or recovery key.”
- “Export readable copy”: dialog “This file is not encrypted”, body “Anyone who gets it can read everything in it. Store it somewhere safe.”, buttons “Cancel” and “Export”. Then `exportPlain()` saved as `connect-export-{YYYY-MM-DD}.json`.
- “Remove from this device” in `--danger`: dialog “Remove Connect from this device?”, body “This deletes the copy on this device and forgets your GitHub token. Your vault on GitHub is not touched.” When `syncView.dirty`, add in `--danger`: “This device has changes that are not uploaded yet. They will be lost.” Buttons “Cancel” and “Remove”. Then `wipeDevice()` and `forgetDevice()`.

**Tags page.** Every tag with its count. Tapping one opens a sheet: “Show people” (People filtered by it), “Rename” (dialog with a text field; if the new name exists the confirm button reads “Merge”), “Delete tag”. Rename and delete run `act(renameTag, "Renamed tag")` or `"Deleted tag"`, both with Undo. Empty: “No tags yet. Add tags to people to group them.”

**About page.** “Connect {version} ({build})”, from the constants `__APP_VERSION__` and `__BUILD_ID__`. Text: “Connect has no server and no analytics. It talks only to GitHub, and only to store your encrypted vault.” Button “Check for updates”. When the page runs on `*.github.io`, a link “Source code” built from the address: `https://github.com/{first host label}/{first path segment}`.

### 12.13 Import (`#/import`)

Full-screen form titled “Import”. One button, “Choose a file”, backed by `<input type="file" accept=".vcf,.json,text/vcard,application/json">`. Read it with `readPickedFile()`. Text that starts with `BEGIN:VCARD` (after any byte-order mark and white space) is a contacts file; anything else goes to `importConnectFile()`.

Help text under the button: “From your phone’s contacts: export them as a .vcf file, then choose it here. From another Connect vault: export a readable copy there.”

**Contacts file.**

1. `parseVCards(text)`, then `isDuplicate(draft, people)` for each.
2. Summary: “{n} contacts found. {m} are already in Connect.” No contacts: “No contacts found in that file.”
3. A list with a checkbox per contact: name, then the first phone or email. New ones are ticked; duplicates are unticked and captioned “Already here”. A “Select all” toggle on top.
4. `TagInput` labelled “Tag everyone you import (optional)”.
5. Primary “Import {k} people”: one `act()` that calls `createPerson` for each ticked draft with the extra tags, then `back()` and a toast “Imported {k} people” with Undo.

**Connect file.** After `importConnectFile()` call `changedOutsideAct()`, then show a toast: “Imported {n} changes” or “Nothing new in that file”.

| `ImportError` | Message |
| --- | --- |
| `not-connect` | “That file isn’t a contacts file or a Connect export.” |
| `other-vault` | “That backup belongs to a different vault. Export a readable copy from that vault and import that instead.” |
| `newer` | “That file comes from a newer version of Connect. Update, then try again.” |
| `unreadable` | “That file is damaged and can’t be read.” |
| File over 20 MB | “That file is too large to import.” |

### 12.14 Voice

- Sentence case. No exclamation marks. No “please”, “oops” or “sorry”.
- Say what happened and what to do next. Name the thing: “token”, “passphrase”, “recovery key”, “vault”, “history entry”.
- A button says what it does, and the toast afterwards uses the same verb: “Delete” then “Deleted {name}”.
- Use the owner’s words for their data: “people”, “history”, “tags”. Never “records”, “interactions” or “entities”.

## 13. Testing and acceptance

The kit’s 65 unit tests guard the core. The interface is accepted with the scripted checks below, first in desktop Chrome against the real repositories, then on the owner’s phone.

### 13.1 Automated tests in the kit

| File | What it proves |
| --- | --- |
| `tests/core.test.ts` (18) | Base64 and base32 round-trips; Argon2id and HKDF known answers; AES-GCM rejects a wrong key, wrong associated data or one flipped bit; vault create, seal, parse, unlock by passphrase and by recovery key; tamper detection; malformed files rejected; the frozen version 1 vault still opens; merge is commutative and idempotent |
| `tests/sync.test.ts` (17) | First push; two devices converge; ETag 304 path; lost race retried; edit during a push; deletions do not come back; passphrase change reaches other devices; crash between push and save; files over 1 MB; every error kind; nothing is overwritten without an explicit choice; only CORS-safe headers are sent |
| `tests/app.test.ts` (30) | Setup, unlock, join, key changes, biometric slot, token replacement, session hand-over, wipe, export and import; nothing readable in IndexedDB or on GitHub; every data operation and derived list; dates; search ranking; vCard 2.1, 3.0 and 4.0 |

Rules: tests must stay green at every commit; never edit the frozen constants `KAT` and `VECTOR` in `core.test.ts`; when a milestone adds pure logic (for example `ui-state.ts` helpers), add a test file for it.

### 13.2 Known answers (for any re-implementation)

```text
Argon2id, password "correct horse battery staple", salt 000102030405060708090a0b0c0d0e0f, 32-byte output
  m=19456 t=2 p=1  ->  818259b6310026a8e0dbac5d2e6927abcfdb07b32258fac4f61b18b80f929085
  m=65536 t=3 p=1  ->  0d1a3c6523c8f06e4e0af9c515aa5b5448cfebd6838f2d52c3d8b6ef8ddc3c2e

HKDF-SHA-256, ikm 0x11 * 32, salt 0x22 * 16, info "connect/recovery/v1" -> AES-256-GCM key
  iv 421b413f45e73d5ca369ec17, aad "aad-1"
  ct 93e86d8c8e7a092fa3341f9976e5eb33475d5d48904464d3966096fc0e  ->  "hello connect"
```

The complete frozen vault (file, passphrase, recovery key) is the `VECTOR` constant at the end of `tests/core.test.ts`.

### 13.3 Check in M0: the real GitHub from a browser’s point of view

```bash
curl -si -X OPTIONS "https://api.github.com/repos/CSlayerGit/Connect-sync/contents/vault.json" \
  -H "Origin: https://cslayergit.github.io" \
  -H "Access-Control-Request-Method: PUT" \
  -H "Access-Control-Request-Headers: authorization,content-type,if-none-match"
```

Pass: status 204; `access-control-allow-origin: *`; `access-control-allow-methods` includes PUT; `access-control-allow-headers` includes Authorization, Content-Type and If-None-Match. If any is missing, stop and report; do not work around it.

### 13.4 Acceptance script (desktop Chrome, `npm run preview`, then again on the deployed site)

The owner supplies the token by typing it into the app. Use throwaway names, never real contacts.

1. **First run.** Fresh profile. Setup step 1 with a wrong token shows the `auth` message. With the right one, step 2a appears.
2. **Create.** A 10-character passphrase is refused. A valid one creates the vault; the recovery key shows; Continue is disabled until the box is ticked.
3. **GitHub.** `Connect-sync` now has `vault.json` and one commit “Connect: rev 1”. The file contains no readable name, token or repository string.
4. **Add.** Add “Test Person One” with the quick form. The toast offers Undo. Within about 3 seconds a commit “Connect: rev 2” appears.
5. **Undo.** Delete the person, tap Undo, the person and their “Met up” entry are back.
6. **Lock.** Lock now. The list is gone from the DOM. Wrong passphrase shakes and says “Wrong passphrase.” The right one opens.
7. **Reload.** Reload the page: lock screen. DevTools, Application, IndexedDB shows two keys with no readable personal text.
8. **Offline.** DevTools offline. Reload: the app loads and unlocks. Add a person: the indicator shows offline. Go online: a commit appears without any tap.
9. **Second device.** A second browser profile, same repository and token: step 2b appears, the passphrase opens it, both people are there.
10. **Conflict.** Take both profiles offline, edit different people in each, go online in turn. Both end with both edits.
11. **Same record.** Edit the same person in both while offline. After syncing, both show the later edit and neither shows an error.
12. **Second tab.** Open the app in a second tab of the same profile: “Connect is open in another tab”. “Use Connect here” locks the first tab.
13. **Token failure.** Revoke the token on GitHub, tap Sync now: the `auth` message with “Replace token”. A new token restores sync.
14. **Missing file.** Delete `vault.json` on GitHub, tap Sync now: “The vault file is gone from GitHub”. “Upload this device’s copy” restores it after the dialog.
15. **Passphrase change.** Change it in profile A. Profile B syncs, is locked, and now needs the new passphrase.
16. **Recovery.** On the lock screen use “Forgot your passphrase?” with the recovery key and set a new passphrase.
17. **Import.** Import a 3-contact `.vcf` built by hand; import it again: all three show as “Already here”.
18. **Export.** The encrypted backup contains no readable name. The readable copy warns first and contains the names.
19. **Auto-lock.** Set 1 minute, wait without touching: the app locks.
20. **Update.** Push a trivial change. After the deploy, returning to the open app shows “A new version of Connect is ready.” Reload shows the new build id in About.
21. **Network.** In the Network panel across all of the above, the only hosts are the app’s own origin and `api.github.com`. The Console shows no CSP violation and no error.

### 13.5 Device script (owner’s phone)

1. Open the app address, add to Home Screen, open from the icon. On iPhone, step 0 appears in Safari and not in the installed app.
2. Set up by joining the existing vault. The keyboard never covers the focused field or the primary button.
3. Turn on biometric unlock. Close the app fully, reopen: the biometric button unlocks.
4. Add a person in under 15 seconds from tapping the add button.
5. Switch to another app for longer than the auto-lock time and return: locked. In the app switcher the Connect card shows no names.
6. Airplane mode: open, unlock, edit. Turn it off: the edit reaches GitHub.
7. Scrub the A to Z index with a thumb; rotate the phone; switch to dark mode; set the system text size two steps larger. Nothing overlaps or is cut off.

### 13.6 Static checks before every release

```bash
npm test && npm run build
grep -c "Content-Security-Policy" dist/index.html                 # 1
grep -rEn "console\.(log|debug|info)" src/ && echo "remove these"   # prints nothing
grep -rEn "localStorage|sessionStorage" src/ | grep -v "src/app/prefs.ts" | grep -v "src/lib/service.ts"   # prints nothing
grep -rEn "https?://" src/ | grep -vE "api\.github\.com|github\.com/settings|wa\.me|t\.me|linkedin\.com|instagram\.com|x\.com|maps\.apple\.com|docs\.github\.com"   # only comments
```

### 13.7 Performance check

In the dev build only, expose `window.__seed(n)` that creates `n` invented people through `act()`. With 2,000: typing in search updates within 50 ms, the list scrolls without blank frames, a save re-encrypts in under 100 ms, and the vault file stays under 1 MB.

## 14. Milestones

Eleven milestones, each ending in a deployed, working app. Finish every milestone the same way: `npm test`, `npm run build`, the static checks of section 13.6, commit, push, wait for the Deploy run, and confirm the new build id on the live site.

| # | Build | Done when |
| --- | --- | --- |
| M0 | **Bootstrap.** Unpack the kit into the `Connect` repository. Enable Pages with source GitHub Actions, then push `main`. Run the CORS check of section 13.3. Create `DECISIONS.md`. Confirm the owner’s answers to section 1.5 | 65 tests pass locally and in the Deploy run. `https://cslayergit.github.io/Connect/` shows the kit’s placeholder page. The CORS check passes |
| M1 | **Shell.** `main.tsx` per section 9.6. `<App>` switching on `phase`. Blocking screens (12.1). `strings.ts`. `components.css` with Button, IconButton, Field, TextArea, Spinner, Dialog, Sheet, ToastHost, Banner, ScreenHeader, ModalHeader, TabBar. Three empty tab screens wired to the router. Update banner | Each phase can be forced in dev and renders. Tabs switch. A test toast shows and dismisses. Light and dark both correct |
| M2 | **Setup and lock.** Setup steps 0 to 3 and 2b (12.2). Lock screen with the forgot-passphrase flow (12.3). Call `setTokenExpiry()` after create or join when a date was given | Acceptance steps 1 to 3, 6, 7, 9 and 16 pass against the real repositories |
| M3 | **People.** Monogram, PersonRow, SearchField, chips, sections, index rail, sort sheet, empty states, `ui-state.ts`. Add person (12.6) with Undo. SyncIndicator | Acceptance steps 4, 5 and 8 pass. Search finds by name, tag, company and phone digits |
| M4 | **Person and edit.** Person screen (12.7) with every section. DateParts, TagInput, contact rows, connection picker. Edit form (12.8). Delete with Undo. Share contact card | Every field in section 6.1 can be entered, shown, changed and cleared. Unknown-id route shows its message |
| M5 | **History and Today.** Entry form (12.9). History on the person screen. Cadence sheet and snooze. Today tab (12.10) with its badge | A person with a 14-day cadence added 15 days ago (seeded) appears under Reach out; adding an entry removes them |
| M6 | **Settings.** Sync page with every message of 12.11. Security page without biometrics. Your data page. Tags page. Appearance. About | Acceptance steps 10 to 15 and 18 to 20 pass |
| M7 | **Import.** Screen 12.13 for both file kinds | Acceptance step 17 passes. A vCard 2.1 file with quoted-printable names imports correctly |
| M8 | **Biometrics.** Setup step 4, the lock-screen button, the Security switch | In Chrome with a DevTools virtual authenticator (internal, resident keys, user verification, PRF on): enable, lock, unlock by passkey. With PRF off: the `no-prf` message |
| M9 | **Polish and devices.** Motion per 11.7. Keyboard shortcuts. Focus management. 200% text. Reduced motion. `window.__seed` and the performance check. Then the owner runs section 13.5 on their phone; fix what it finds | Acceptance step 21 passes. The device script passes on the owner’s phone. Lighthouse reports the app as installable with accessibility 95 or higher |
| M10 | **Handover.** Rewrite `README.md` as the owner’s manual: first setup, adding a device, replacing a token, recovery, compacting history, updating. Finish `DECISIONS.md`. Tag `v1.0.0` | The test vault is gone (section 14.3) and the owner can add a second device using only the README |

### 14.1 Order of work inside a milestone

1. Add the strings to `strings.ts`.
2. Build the components in isolation with invented data.
3. Wire them to the store and the kit functions named in the screen’s section.
4. Walk every state in the section: empty, busy, each error, offline.
5. Check light and dark, a 360 px wide viewport and a 1280 px wide one.

### 14.2 What never to do to get a milestone green

- Do not weaken the CSP, add `'unsafe-inline'`, or load anything from another origin.
- Do not skip or edit a failing kit test; a failing test means the change is wrong.
- Do not store the passphrase, the data key or decrypted data anywhere but component state and the session.
- Do not test with the owner’s real contacts, and do not commit screenshots that show any.

### 14.3 Clean slate before handover

Acceptance runs against the real `Connect-sync` with invented people and a test passphrase. Before M10 is done:

1. In every test browser profile: Settings, Your data, “Remove from this device”.
2. Delete `vault.json` from `Connect-sync`, so the repository holds no vault.
3. The owner then runs first setup on their own device with their own passphrase, and saves the recovery key. The agent is not present for this step.

## 15. Operations and later work

The procedures the owner will need after launch. M10 turns this section into the README.

### 15.1 Add a device

1. On the new device, open the app address and install it to the Home Screen.
2. Create a new token for this device (section 4.1, step 4), named after the device.
3. Run setup. Connect finds the vault and asks for the passphrase.
4. Optionally turn on biometric unlock.

### 15.2 Replace a token

Create a new token on GitHub, then Settings, Sync, “Replace access token”. Delete the old token on GitHub. Nothing else changes.

### 15.3 Lost or stolen device

1. On GitHub, delete that device’s token. The device can no longer read or write the repository.
2. The copy on the device stays encrypted under the passphrase. If the passphrase was weak or may be known, treat the data as exposed; changing the passphrase later does not re-encrypt a copy someone already holds.

### 15.4 Forgotten passphrase, lost recovery key

- Passphrase forgotten: lock screen, “Forgot your passphrase?”, enter the recovery key, choose a new passphrase.
- Recovery key lost but passphrase known: Settings, Security, “Make a new recovery key”.
- Both lost, but a device still unlocks with biometrics: export a readable copy at once, then create a new vault and import it.
- Everything lost: the data cannot be recovered. That is the design.

### 15.5 Go back to an earlier version

Every sync is a commit in `Connect-sync`. A device that still holds newer data will merge it back in, so a true rollback has three steps:

1. On every device: Settings, Your data, “Remove from this device”.
2. On GitHub, restore the wanted version of `vault.json` (open the commit, copy the file, commit it again).
3. Set each device up again.

### 15.6 Compact the repository history

Needed only when Settings shows the repository above 500 MB. Run on a computer; devices keep working because the file’s content, and therefore its blob SHA, does not change.

```bash
git clone https://github.com/CSlayerGit/Connect-sync && cd Connect-sync
git checkout --orphan compact && git add -A && git commit -m "Connect: compact history"
git branch -M main && git push --force origin main
```

This discards the earlier versions that section 15.5 relies on. Export an encrypted backup first.

### 15.7 Update the app

Push to `main` in `Connect`. The workflow tests, builds and deploys. Open devices show “A new version of Connect is ready.” the next time they come to the foreground. If a change raises the data `schema`, update every device before editing on any of them.

### 15.8 Move to a custom domain later

A new address is a new origin, and storage does not move with it. After the switch each device runs setup again and joins the existing vault. Biometric passkeys are tied to the old address and must be re-enabled.

### 15.9 Not in version 1

| Idea | Note |
| --- | --- |
| Photos | Would need resizing and a second encrypted file, or the vault grows fast |
| Pick from phone contacts | The Contact Picker API works on Android Chrome only |
| Per-field merge | Today the newer record wins whole; fine for one person on two devices |
| Data-key rotation | Needs a new vault and a re-encrypt on every device |
| Hiding the vault’s size | Pad the payload to fixed steps before encrypting |
| Reminders outside the app | Needs push notifications and therefore a server; a calendar export of birthdays is a serverless alternative |
| Other languages | Strings are already centralised |
| Setting up a device by QR code | Removes typing the token on a phone |
