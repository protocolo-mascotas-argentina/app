import { mount } from 'svelte';
import App from './App.svelte';
import { app, start } from './lib/app.svelte';
import '@fontsource-variable/figtree'; // self-hosted, cached offline like the rest of the app (OFL-1.1)
import './app.css';
import { bootTheme } from './lib/theme';

bootTheme(); // before mount, so the first frame already has the chosen theme

mount(App, { target: document.getElementById('app')! });
void start();

/**
 * Updates: deploying new files is enough. The new service worker downloads in the
 * background and waits; the app shows a banner and switches when the user taps it.
 */
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', async () => {
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const offer = (w: ServiceWorker) => (app.update = () => w.postMessage('SKIP_WAITING'));
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
      });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloading) {
        reloading = true;
        location.reload();
      }
    });
    // Look for a new version when the app comes back to the foreground.
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reg.update());
  });
}
