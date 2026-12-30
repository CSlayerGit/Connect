# Decisions

Choices made while building the interface, where the build spec (`SPEC.md`) was silent or the build environment set a limit. Newest section last.

## Status on 31 December 2026

The interface for milestones M1 to M9 is built. It was checked in headless Chrome against an in-memory stand-in for `api.github.com`, never against the real repositories, because the spec forbids the agent from holding the owner's token (section 1.2, rule 4).

| Check | Result |
| --- | --- |
| Unit tests | 77 pass: the kit's 65 untouched, plus 12 in `tests/ui.test.ts` for the interface's pure helpers and strings |
| Type-check and production build | Pass. 13 files precached, CSP meta tag present |
| Static checks of section 13.6 | Pass. The one new address in `src/` is the "Source code" link that section 12.12 asks for (`src/ui/format.ts`) |
| Acceptance steps 1 to 9, 12 to 14, 16 to 18 | Pass against the stand-in GitHub, on the production build served by `npm run preview` |
| Acceptance step 21 | Pass: only the app's origin and `api.github.com` were contacted; no CSP violation |
| Section 13.7 with 2,000 seeded people | Search under 50 ms per keystroke (worst seen 41 ms), re-encrypt about 30 ms, vault file 140 KB |
| Layout | Checked at 360, 390 and 1280 px wide, in light and dark, and with text at 200% |
| M8 with a virtual authenticator (PRF on) | Enable at setup, lock, unlock by passkey, turn off and on in Security: pass |

Still open, and only the owner can close them:

1. **Enable GitHub Pages** (section 4.1, step 3). The agent had no signed-in `gh`, so the Deploy workflow has nothing to publish to yet. Settings, Pages, Source: GitHub Actions, then re-run the latest Deploy run.
2. **CORS check of section 13.3.** The build environment's proxy answered the `OPTIONS` request itself (405), so the real answer from GitHub was not seen. Run the `curl` command from a normal network; the first real "Check connection" in the app proves the same thing.
3. **Acceptance against the real repositories** (section 13.4) and the **device script** (section 13.5). Steps 10, 11, 15, 19 and 20 were not scripted; the code paths they use (merge, slot change, auto-lock, update banner) are kit code covered by the kit's tests.
4. **Section 1.5.** No answer was given, so the defaults stand: no custom domain, token lifetime one year.
5. **`v1.0.0` is not tagged.** M10 asks for the tag after the device script passes and the test vault is gone. No test vault was ever written to `Connect-sync`.

## Changes to kit files

| File | Change | Why |
| --- | --- | --- |
| `sw.template.js` | `cache.match(..., { ignoreVary: true })` | A host that answers with `Vary: Origin` (Vite's preview server does; a CDN in front of a custom domain may) made the cached script and stylesheet miss, because module scripts are requested with an `Origin` header and the precache request has none. The app then failed to start offline. GitHub Pages does not send that header, so the deployed site was not affected, but the lookup should not depend on it |
| `src/main.tsx` | Replaced, as section 9.6 says | |
| `README.md` | Rewritten as the owner's manual, as M10 says | |

Nothing under `src/lib/` or `src/app/` was changed. No dependency was added, removed or upgraded.

## Structure

- `src/ui/strings.ts` holds every sentence. `src/ui/format.ts` holds the pure display and form helpers and is the part covered by `tests/ui.test.ts`. `src/ui/ui-state.ts` holds interface-only signals.
- Shared components are in `src/ui/components.tsx` (static) and `src/ui/layers.tsx` (sheet, dialog, toast, the screen stack, the unsaved-changes guard), not one file per component. The spec fixes `screens/` as one file per screen and leaves `ui/` open.
- `src/screens/shared.tsx` and `src/screens/pickers.tsx` hold pieces used by several screens (passphrase pair, recovery key step, remove-device dialog, people picker, cadence and connection sheets).
- `src/ui/dev.ts` is loaded by the dev server only. It adds `window.__seed(n)` (section 13.7), `window.__phase(name)` and `window.__toast()` (M1).

## Behaviour where the spec was silent

| Area | Decision |
| --- | --- |
| Back button | A sheet, a dialog and a form with unsaved changes each put one extra entry in the browser history with the same address, so the phone's Back closes them (or asks "Discard your changes?") instead of leaving the screen. Entries carry an id, so a dialog over a dirty form pops only its own |
| Screen stack | The person screen stays mounted under the forms opened from it. A screen that closes stays mounted for 260 ms to play its slide-out |
| Toast position | 16 px above the tab bar as specified, but aligned left and kept clear of the add button, which sits at the same height. While a sheet or dialog is open, toasts move to the top so they never cover its buttons |
| Setup, `vault-exists` | If another device creates the vault between "Check connection" and "Create vault", setup checks again and moves to "Unlock your vault". The spec has no sentence for this case |
| Setup, after a recovery-key join | The button under "Choose a new passphrase" reads "Save" |
| Lock screen | The passphrase field's label is visually hidden and shown as its placeholder, as in the spec's drawing. "Remove Connect from this device" on the lock screen cannot show the unsynced-changes warning, because that fact is only known while unlocked |
| Biometric failures | Counted per launch, so three failures hide the button until the app is reopened, as section 5.7 says |
| People, chips | A selected tag that is not among the 12 most used still shows as a chip. "More" appears only when there are more than 12 tags |
| People, no matches from chips alone | Title "No matches" with no sentence and no button, since both spec sentences quote a search text |
| Index rail | Letters are 13 px fixed, not `rem`: the strip's height is set by the screen, so larger text would overlap. Everything else scales |
| Add person, "Save and add details" | No "Added {name}" toast, because its Undo would delete the person whose edit form is open |
| Add person, "Open" on the duplicate hint | Replaces the form with that person's screen without asking |
| Add person, "Met on" | "Change" reveals the three selects prefilled with today |
| Person, cadence | A quiet "Change" beside the cadence label reopens the cadence sheet, which is the only place "Off" can be chosen from this screen |
| Person, connections | "Add connection" sits inside the Connections section, so with no connections yet it is reached through Edit person, as the section is omitted when empty |
| Person, "Added {date}" | Written as a full date, "30 December 2026" |
| Incomplete dates | Day without month, or month without year outside birthday mode, are passed to `cleanDraft()` as an invalid value so the kit's own message appears under the field |
| Edit person, after Delete | Closes the form and the person screen under it |
| History entry, discard | Uses "Discard your changes?" |
| Import, Connect file | After a file that changed something, the screen closes; "Nothing new in that file" leaves it open |
| Import, list captions | The first phone or email, then "Already here" on its own line |
| Settings, "Synced {time ago}" | "just now", "3 minutes ago", "2 hours ago", "4 days ago" |
| Settings, repository size | One decimal under 10 MB, whole numbers above |
| Settings, enabling biometrics | The dialog's title is the switch's label and its button reads "Turn on" |
| Settings, new recovery key | The dialog's title is "Make a new recovery key" and its button reads "Continue" |
| About, "Check for updates" | Calls the kit's `checkForUpdate()`, which the kit limits to once an hour |
| Console | Unknown errors log the error's `name` with `console.error`, nothing else (section 10.2) |
| App mark | Drawn as inline SVG with the icon's own three colours, so it needs no image request and looks the same in dark mode |

## Upgrade wishes

None. Every package is at the version the kit pinned.

## Later work

Ideas recorded for after version 1, in addition to section 15.9 of the spec.

| Idea | Note |
| --- | --- |
| Family view (owner's note, 31 December 2026) | Show every family as profiles on a canvas. A family is first proposed from a shared last name, then settled by confirming or adding a relation. Each family shows parents, grandparents, siblings, cousins and so on. Today's model has one `family` link kind with no direction or degree, so this needs typed relations (parent of, sibling of, partner of) from which grandparents and cousins are derived, a way to dismiss a proposed family so it is not offered again, and a canvas layout. Adding an optional field to a link needs no migration (section 6.6) |
