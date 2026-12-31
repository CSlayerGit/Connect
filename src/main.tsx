// Entry point (build spec, section 9.6).
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import { render } from 'preact';
import { applyTheme } from './app/prefs';
import { boot } from './app/store';
import { registerServiceWorker } from './app/sw-client';
import { App } from './ui/App';

// frame-ancestors cannot be set from a meta tag: refuse to run inside a frame.
if (window.top === window.self) {
  applyTheme();
  render(<App />, document.getElementById('app')!);
  void boot();
  void registerServiceWorker();
  // iOS shows :active styles only while something listens for touches. Pressed states depend on it.
  document.addEventListener('touchstart', () => undefined, { passive: true });
  if (import.meta.env.DEV) void import('./ui/dev');
}
