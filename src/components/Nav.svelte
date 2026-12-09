<script lang="ts">
  import { route } from '../lib/router.svelte';
  import { unseenCount } from '../lib/app.svelte';

  const items = [
    { href: '', label: 'Casos', d: 'M4 6h16M4 12h16M4 18h10' },
    { href: 'mapa', label: 'Mapa', d: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2ZM9 4v14M15 6v14' },
    { href: 'nuevo', label: 'Nuevo', d: 'M12 5v14M5 12h14' },
    { href: 'sync', label: 'Compartir', d: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2' },
    { href: 'ajustes', label: 'Ajustes', d: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 12l2-1-1-3-2 .3-1.4-1.4.3-2-3-1-1 2h-2l-1-2-3 1 .3 2L6 7.3 4 7 3 10l2 1v2l-2 1 1 3 2-.3 1.4 1.4-.3 2 3 1 1-2h2l1 2 3-1-.3-2 1.4-1.4 2 .3 1-3-2-1z' },
  ];
  const active = (href: string) => (href === '' ? route.name === '' || route.name === 'caso' || route.name === 'seguidos' : route.name === href);
</script>

<nav>
  {#each items as it}
    <a href="#/{it.href}" class:on={active(it.href)} aria-current={active(it.href) ? 'page' : undefined}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={it.d} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
      <span>{it.label}</span>
      {#if it.href === '' && unseenCount()}<b>{unseenCount()}</b>{/if}
    </a>
  {/each}
</nav>

<style>
  nav {
    position: fixed;
    inset: auto 0 0 0;
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    background: var(--card);
    border-top: 1px solid var(--line);
    padding-bottom: env(safe-area-inset-bottom);
    z-index: 10;
  }
  a {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 0.5rem 0 0.45rem;
    color: var(--muted);
    text-decoration: none;
    font-size: 0.72rem;
  }
  a.on {
    color: var(--accent);
    font-weight: 600;
  }
  b {
    position: absolute;
    top: 4px;
    left: calc(50% + 6px);
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9px;
    background: var(--danger);
    color: #fff;
    font-size: 0.7rem;
    line-height: 18px;
  }
</style>
