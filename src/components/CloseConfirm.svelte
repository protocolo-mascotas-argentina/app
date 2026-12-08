<script lang="ts">
  import Photo from './Photo.svelte';
  import { wording } from '../lib/heartbeat';
  import type { PetCase } from '../lib/types';

  /**
   * Closing one of my cases asks once first, like the first step of misionmascota.org's reunion form: the pet's photo,
   * one big yes and a way out. Nothing else to fill in, so closing stays a two-tap job, but a stray tap never closes a
   * case. Taps in the first moments after opening are ignored, so a double tap on the button that opened it does not
   * land on the yes. st: the close being confirmed (R reunited, I gave up); null when shut.
   */
  let { c, st = $bindable(null), onconfirm }: { c: PetCase; st: 'R' | 'I' | null; onconfirm: (st: 'R' | 'I') => void } = $props();

  const GRACE = 400; // ms
  const w = $derived(wording(c));
  const happy = $derived(st === 'R');
  let openedAt = 0;
  let panel = $state<HTMLElement>();

  $effect(() => {
    if (!st) return;
    openedAt = performance.now();
    panel?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (st = null);
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  });

  function yes() {
    if (!st || performance.now() - openedAt < GRACE) return;
    const was = st;
    st = null;
    onconfirm(was);
  }
</script>

{#if st}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" onclick={() => (st = null)}></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="close-title" tabindex="-1" bind:this={panel}>
    <div class="grab" aria-hidden="true"></div>
    <div class="pic"><Photo {c} /></div>
    {#if happy}<p class="kicker">Un final feliz 🐾</p>{/if}
    <h2 id="close-title">{happy ? w.title : w.giveUpTitle}</h2>
    <p class="help">
      {#if happy}
        Cerramos el caso como reencuentro{c.url ? ', también en misionmascota.org,' : ''} y, al compartir, los demás teléfonos lo ven reunido.
      {:else}
        Cerramos el caso{c.url ? ' y el aviso en misionmascota.org' : ''}, y deja de viajar entre teléfonos.
      {/if}
      Si te equivocaste, lo podés reabrir.
    </p>
    <button class="btn yes" class:primary={happy} onclick={yes}>{happy ? w.confirm : w.giveUpConfirm}</button>
    <button class="btn ghost" onclick={() => (st = null)}>Todavía no</button>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 0.35);
    z-index: 30;
    animation: fade 0.15s ease-out;
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    max-width: 640px;
    margin: 0 auto;
    max-height: 85vh;
    overflow-y: auto;
    display: grid;
    gap: 0.6rem;
    justify-items: center;
    text-align: center;
    background: var(--card);
    border-radius: 18px 18px 0 0;
    padding: 0.4rem 1rem calc(1rem + env(safe-area-inset-bottom));
    z-index: 31;
    outline: none;
    animation: up 0.18s ease-out;
  }
  .grab {
    width: 2.5rem;
    height: 4px;
    border-radius: 2px;
    background: var(--line);
    margin: 0.2rem auto 0.2rem;
  }
  .pic {
    width: 7rem;
    height: 7rem;
    border-radius: 50%;
    overflow: hidden;
    border: 3px solid var(--card);
    box-shadow: 0 4px 14px rgb(0 0 0 / 0.2);
  }
  .pic :global(img) {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .kicker {
    margin: 0.3rem 0 0;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--accent);
  }
  h2 {
    margin: 0;
    font-size: 1.4rem;
  }
  .help {
    margin: 0;
  }
  .btn {
    width: 100%;
  }
  .yes {
    padding-block: 0.9rem;
    font-size: 1.05rem;
    margin-top: 0.4rem;
  }
  @keyframes up {
    from {
      transform: translateY(100%);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
</style>
