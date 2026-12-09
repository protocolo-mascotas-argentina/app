<script lang="ts">
  import { linkSite } from '../lib/links';

  /**
   * "También publicado en": one chip per link. Known platforms open at once; any other site first shows its full
   * address, since a case from an unknown phone could point anywhere.
   */
  let { links }: { links: string[] } = $props();
  let ask = $state<string | null>(null);
</script>

<div class="chips">
  {#each links as l (l)}
    {@const s = linkSite(l)}
    {#if s.platform}
      <a class="chip" href={l} target="_blank" rel="noopener noreferrer"><b>{s.platform.tag}</b>{s.platform.label}</a>
    {:else}
      <button type="button" class="chip" aria-expanded={ask === l} onclick={() => (ask = ask === l ? null : l)}><b>🔗</b>{s.host}</button>
    {/if}
  {/each}
</div>
{#if ask}
  <div class="ask" role="dialog" aria-label="Abrir sitio externo">
    <p>Este link lleva a otro sitio, que no es una red social conocida. Fijate que la dirección sea la que esperás:</p>
    <code>{ask}</code>
    <p class="help">Nunca pongas contraseñas ni datos de pago en un sitio al que llegaste desde un caso.</p>
    <div class="row">
      <a class="btn small primary" href={ask} target="_blank" rel="noopener noreferrer" onclick={() => (ask = null)}>Abrir sitio externo</a>
      <button type="button" class="btn small ghost" onclick={() => (ask = null)}>Cancelar</button>
    </div>
  </div>
{/if}

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.7rem 0.35rem 0.35rem;
    border-radius: 99px;
    border: 1px solid var(--line);
    background: var(--card);
    color: inherit;
    font: inherit;
    font-size: 0.9rem;
    text-decoration: none;
  }
  .chip b {
    display: inline-grid;
    place-items: center;
    min-width: 1.6rem;
    height: 1.4rem;
    padding: 0 0.25rem;
    border-radius: 99px;
    background: var(--soft);
    font-size: 0.7rem;
  }
  .ask {
    margin-top: 0.5rem;
    padding: 0.6rem 0.8rem;
    border-left: 4px solid var(--warn);
    border-radius: 8px;
    background: var(--card);
    display: grid;
    gap: 0.4rem;
  }
  .ask p {
    margin: 0;
  }
  .ask code {
    word-break: break-all;
    font-size: 0.85rem;
  }
  .row {
    display: flex;
    gap: 0.4rem;
  }
</style>
