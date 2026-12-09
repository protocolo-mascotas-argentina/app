<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { nameOf } from '../lib/contacts';

  /**
   * How a key shows anywhere in the app: avatar, my name for it or "Persona 4821 0937", ✓ when I trust it.
   * link: wrap it in a link to the person's page.
   */
  let { pk, link = false }: { pk: string; link?: boolean } = $props();

  const hue = $derived([...pk.slice(0, 8)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7));
  const c = $derived(app.contacts[pk]);
  const label = $derived(pk === app.pk ? 'Vos' : nameOf(pk, app.contacts));
</script>

{#snippet body()}
  <span class="av" style="--h:{hue}" aria-hidden="true">{(c?.name || pk).slice(0, 2).toUpperCase()}</span>
  <b class:named={!!c?.name}>{label}</b>
  {#if c?.trust}<span class="ok" title="De confianza">✓</span>{/if}
  {#if app.blocked.has(pk)}<span class="blk">bloqueada</span>{/if}
{/snippet}

{#if link}
  <a class="chip" href="#/persona/{encodeURIComponent(pk)}">{@render body()}</a>
{:else}
  <span class="chip">{@render body()}</span>
{/if}

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }
  a.chip b {
    text-decoration: underline;
    text-decoration-color: var(--line);
  }
  .av {
    flex: none;
    width: 1.8rem;
    height: 1.8rem;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 0.72rem;
    font-weight: 700;
    color: #fff;
    background: hsl(var(--h) 55% 45%);
  }
  b {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  b:not(.named) {
    font-family: ui-monospace, monospace;
    font-weight: 500;
  }
  .ok {
    color: var(--brand);
    font-weight: 700;
  }
  .blk {
    font-size: 0.75rem;
    color: var(--accent);
  }
</style>
