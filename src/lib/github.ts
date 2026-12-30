// Minimal GitHub REST client: exactly the four calls Connect needs, straight from the browser.
//
// CORS rules this file depends on (docs.github.com, "Using CORS and JSONP"):
//   allowed request headers: Authorization, Content-Type, If-Match, If-Modified-Since, If-None-Match,
//                            If-Unmodified-Since, X-Requested-With   (Accept is safelisted by browsers)
//   exposed response headers: ETag, Link, x-ratelimit-*, ...
// Therefore: do NOT send X-GitHub-Api-Version or any other custom header.
import { b64, unb64, utf8, fromUtf8 } from './bytes';

export type GitHubErrorKind =
  | 'network' // fetch threw: offline, DNS, CORS, timeout
  | 'auth' // 401: token invalid, expired or revoked
  | 'forbidden' // 403 without rate-limit markers: token lacks permission
  | 'not-found' // 404
  | 'conflict' // 409 or 422 on PUT: our sha is stale
  | 'rate-limit' // 403/429 with rate-limit markers
  | 'server' // 5xx
  | 'unexpected'; // anything else

export class GitHubError extends Error {
  constructor(public kind: GitHubErrorKind, public status = 0, public retryAfterSec = 0, detail = '') {
    super(`github ${kind}${status ? ' ' + status : ''}${detail ? ': ' + detail : ''}`);
    this.name = 'GitHubError';
  }
}

export interface GitHubConfig {
  owner: string;
  repo: string;
  token: string;
  path?: string; // default 'vault.json'
  fetch?: typeof fetch; // injectable for tests
}

export interface RepoInfo {
  fullName: string;
  isPrivate: boolean;
  canPush: boolean;
  sizeKb: number;
  defaultBranch: string;
}

export type GetFileResult =
  | { status: 'unchanged' }
  | { status: 'missing' }
  | { status: 'ok'; sha: string; etag: string | null; text: string };

const API = 'https://api.github.com';
const TIMEOUT_MS = 30_000;

export function createGitHub(cfg: GitHubConfig) {
  const doFetch = cfg.fetch ?? fetch.bind(globalThis);
  const path = cfg.path ?? 'vault.json';
  const repoUrl = `${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
  const fileUrl = `${repoUrl}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;

  async function call(url: string, init: { method?: string; accept?: string; etag?: string | null; body?: unknown } = {}): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cfg.token}`,
      Accept: init.accept ?? 'application/vnd.github+json',
    };
    if (init.etag) headers['If-None-Match'] = init.etag;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: init.method ?? 'GET',
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        cache: 'no-store', // GitHub sends max-age=60; never let the HTTP cache answer
        credentials: 'omit',
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
        signal: ctl.signal,
      });
    } catch {
      throw new GitHubError('network');
    } finally {
      clearTimeout(timer);
    }
    if (res.ok || res.status === 304) return res;
    const retryAfter = Number(res.headers.get('retry-after')) || 0;
    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = Number(res.headers.get('x-ratelimit-reset')) || 0;
    let detail = '';
    try {
      detail = String(((await res.json()) as { message?: unknown }).message ?? '');
    } catch { /* body is not JSON */ }
    const limited = res.status === 429 || (res.status === 403 && (remaining === '0' || retryAfter > 0 || /rate limit/i.test(detail)));
    if (limited) {
      const wait = retryAfter || Math.max(0, reset - Math.floor(Date.now() / 1000)) || 60;
      throw new GitHubError('rate-limit', res.status, wait, detail);
    }
    if (res.status === 401) throw new GitHubError('auth', 401, 0, detail);
    if (res.status === 403) throw new GitHubError('forbidden', 403, 0, detail);
    if (res.status === 404) throw new GitHubError('not-found', 404, 0, detail);
    if (res.status === 409 || res.status === 422) throw new GitHubError('conflict', res.status, 0, detail);
    if (res.status >= 500) throw new GitHubError('server', res.status, 0, detail);
    throw new GitHubError('unexpected', res.status, 0, detail);
  }

  return {
    /** Used at setup and to tell "file missing" from "repository unreachable". */
    async getRepo(): Promise<RepoInfo> {
      const r = (await (await call(repoUrl)).json()) as {
        full_name: string; private: boolean; size: number; default_branch: string; permissions?: { push?: boolean };
      };
      return {
        fullName: r.full_name,
        isPrivate: r.private === true,
        canPush: r.permissions?.push === true,
        sizeKb: r.size,
        defaultBranch: r.default_branch,
      };
    },

    /** Pass the ETag from the previous 'ok' result to get 'unchanged' cheaply. */
    async getFile(etag: string | null = null): Promise<GetFileResult> {
      let res: Response;
      try {
        res = await call(fileUrl, { accept: 'application/vnd.github.object+json', etag });
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'not-found') return { status: 'missing' };
        throw e;
      }
      if (res.status === 304) return { status: 'unchanged' };
      const j = (await res.json()) as { type?: string; sha?: string; encoding?: string; content?: string };
      if (j.type !== 'file' || typeof j.sha !== 'string') throw new GitHubError('unexpected', res.status, 0, 'not a file');
      const newEtag = res.headers.get('etag');
      if (j.encoding === 'base64' && typeof j.content === 'string' && j.content.length > 0) {
        return { status: 'ok', sha: j.sha, etag: newEtag, text: fromUtf8(unb64(j.content)) };
      }
      // Files over 1 MB come back with empty content: fetch the blob raw (works up to 100 MB).
      const blob = await call(`${repoUrl}/git/blobs/${j.sha}`, { accept: 'application/vnd.github.raw+json' });
      return { status: 'ok', sha: j.sha, etag: newEtag, text: await blob.text() };
    },

    /** sha = blob sha being replaced, or null to create. Throws GitHubError('conflict') when stale. */
    async putFile(text: string, sha: string | null, message: string): Promise<{ sha: string }> {
      const body: Record<string, string> = { message, content: b64(utf8(text)) };
      if (sha) body.sha = sha;
      const j = (await (await call(fileUrl, { method: 'PUT', body })).json()) as { content?: { sha?: string } };
      if (typeof j.content?.sha !== 'string') throw new GitHubError('unexpected', 200, 0, 'no sha in response');
      return { sha: j.content.sha };
    },
  };
}

export type GitHubClient = ReturnType<typeof createGitHub>;

/** Accepts 'owner/repo', 'https://github.com/owner/repo(.git)' or 'git@github.com:owner/repo.git'. */
export function parseRepoRef(input: string): { owner: string; repo: string } | null {
  const s = input.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/^git@github\.com:/i, '')
    .replace(/\.git$/i, '').replace(/\/+$/, '');
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(s);
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}
