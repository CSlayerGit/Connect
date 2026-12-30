# Connect

A private, encrypted record of the people you know. Static web app, no server.
The app is hosted from this (public) repository with GitHub Pages; the data lives, encrypted, in a separate private repository.

This repository currently holds the **starter kit**: the tested core library, app state layer and build setup. The interface is built by following the Connect build spec in [`SPEC.md`](SPEC.md), starting at section 1 and working through the milestones in section 14.

## Commands

| Command | What it does |
| --- | --- |
| `npm ci` | Install exact dependency versions |
| `npm test` | Run the unit tests (crypto, vault format, merge, sync, flows, helpers) |
| `npm run dev` | Local dev server |
| `npm run build` | Type-check, then build `dist/` including `sw.js` and the CSP meta tag |
| `npm run preview` | Serve `dist/` locally |
| `npm run icons` | Regenerate PNG icons from `public/icons/icon.svg` |

## Layout

- `SPEC.md` — the build spec: architecture, security design, data model, every screen, milestones.
- `src/lib/` — framework-free core: encryption, vault file format, GitHub client, sync engine, device flows, data operations, search, vCard. Covered by `tests/`.
- `src/app/` — signals store, sync scheduler and auto-lock, router, preferences, service-worker client.
- `src/styles/tokens.css`, `base.css` — design tokens and reset.
- `sw.template.js`, `vite.config.ts` — service worker and build plugin.
- `.github/workflows/deploy.yml` — test, build and publish to GitHub Pages on every push to `main`.

## Security rules for contributors

- Do not add a network destination. The Content-Security-Policy in `vite.config.ts` allows only this origin and `api.github.com`.
- Do not add a runtime dependency without a strong reason; every dependency can read the unlocked vault.
- Do not send any request header to GitHub other than `Authorization`, `Accept`, `Content-Type`, `If-None-Match` (CORS).
- Never change the frozen test vectors in `tests/core.test.ts`. A vault written by version 1 must open forever.
