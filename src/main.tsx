// Placeholder shell from the starter kit. Milestone M1 replaces this file (see the build spec, section 9).
import '@fontsource-variable/newsreader/wght.css';
import './styles/tokens.css';
import './styles/base.css';
import { render } from 'preact';

function App() {
  return (
    <main>
      <h1 class="name">Connect</h1>
      <p>
        Starter kit {__APP_VERSION__} ({__BUILD_ID__}). The core library is in src/lib; the interface is not built yet.
      </p>
    </main>
  );
}

render(<App />, document.getElementById('app')!);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' });
}
