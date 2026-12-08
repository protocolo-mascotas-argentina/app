<script lang="ts">
  import { app, updateSettings } from '../lib/app.svelte';
</script>

<div class="vt" role="group" aria-label="Vista">
  <button class:on={app.settings.view === 'list'} aria-pressed={app.settings.view === 'list'} aria-label="Lista" title="Lista" onclick={() => updateSettings({ view: 'list' })}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M3 5h4v4H3zm6 1h12v2H9zM3 10h4v4H3zm6 1h12v2H9zm-6 4h4v4H3zm6 1h12v2H9z"/></svg>
  </button>
  <button class:on={app.settings.view === 'grid'} aria-pressed={app.settings.view === 'grid'} aria-label="Fotos grandes" title="Fotos grandes" onclick={() => updateSettings({ view: 'grid' })}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm10 0h8v8h-8z"/></svg>
  </button>
</div>

<style>
  .vt {
    display: inline-flex;
    border: 1px solid var(--line);
    border-radius: 10px;
    overflow: hidden;
    flex: none;
  }
  button {
    display: grid;
    place-items: center;
    width: 2.5rem;
    height: 2.25rem;
    border: 0;
    background: var(--card);
    color: var(--muted);
    cursor: pointer;
  }
  button.on {
    background: color-mix(in srgb, var(--accent) 14%, var(--card));
    color: var(--accent);
  }
</style>
