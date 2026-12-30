// In-memory stand-in for the four GitHub endpoints Connect uses. Pass `fake.fetch` as GitHubConfig.fetch.
import { b64, unb64, utf8, fromUtf8 } from '../src/lib/bytes';

export class FakeGitHub {
  file: { text: string; sha: string } | null = null;
  repoExists = true;
  isPrivate = true;
  canPush = true;
  validToken = 't0ken';
  log: string[] = [];
  /** Runs once, just before the next PUT is evaluated. Use it to simulate another device winning the race. */
  beforeNextPut: (() => void | Promise<void>) | null = null;
  /** Force the next response: e.g. { status: 500 } or 'network'. */
  failNext: { status: number; headers?: Record<string, string>; message?: string } | 'network' | null = null;
  /** When true, file GETs answer like GitHub does for files over 1 MB. */
  bigFileMode = false;
  private n = 0;

  private newSha(): string {
    this.n++;
    return this.n.toString(16).padStart(40, '0');
  }

  /** Simulate a write by something other than the client under test. */
  writeDirect(text: string): void {
    this.file = { text, sha: this.newSha() };
  }

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const h = new Headers(init.headers);
    const path = url.replace('https://api.github.com', '');
    this.log.push(`${method} ${path}`);
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      new Response(status === 304 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

    if (this.failNext) {
      const f = this.failNext;
      this.failNext = null;
      if (f === 'network') throw new TypeError('Failed to fetch');
      return json(f.status, { message: f.message ?? 'forced failure' }, f.headers);
    }
    if (h.get('authorization') !== `Bearer ${this.validToken}`) return json(401, { message: 'Bad credentials' });
    if (!this.repoExists) return json(404, { message: 'Not Found' });

    if (method === 'GET' && path === '/repos/me/connect-data') {
      return json(200, { full_name: 'me/connect-data', private: this.isPrivate, size: 12, default_branch: 'main', permissions: { push: this.canPush } });
    }
    if (method === 'GET' && path === '/repos/me/connect-data/contents/vault.json') {
      if (!this.file) return json(404, { message: 'Not Found' });
      const etag = `W/"${this.file.sha}"`;
      if (h.get('if-none-match') === etag) return json(304, null, { etag });
      const content = this.bigFileMode ? '' : b64(utf8(this.file.text)).replace(/(.{60})/g, '$1\n');
      return json(200, { type: 'file', sha: this.file.sha, size: this.file.text.length, encoding: this.bigFileMode ? 'none' : 'base64', content }, { etag });
    }
    if (method === 'GET' && path.startsWith('/repos/me/connect-data/git/blobs/')) {
      if (!this.file || !path.endsWith(this.file.sha)) return json(404, { message: 'Not Found' });
      return new Response(this.file.text, { status: 200 });
    }
    if (method === 'PUT' && path === '/repos/me/connect-data/contents/vault.json') {
      if (this.beforeNextPut) {
        const hook = this.beforeNextPut;
        this.beforeNextPut = null;
        await hook();
      }
      const body = JSON.parse(String(init.body)) as { message: string; content: string; sha?: string };
      if (this.file && !body.sha) return json(422, { message: 'Invalid request. "sha" wasn\'t supplied.' });
      if (this.file && body.sha !== this.file.sha) return json(409, { message: 'vault.json does not match ' + body.sha });
      if (!this.file && body.sha) return json(404, { message: 'Not Found' });
      const created = !this.file;
      this.file = { text: fromUtf8(unb64(body.content)), sha: this.newSha() };
      return json(created ? 201 : 200, { content: { sha: this.file.sha }, commit: { sha: 'c' + this.file.sha } });
    }
    return json(404, { message: 'Not Found' });
  };

  count(prefix: string): number {
    return this.log.filter((l) => l.startsWith(prefix)).length;
  }
}
