<script lang="ts">
  import { vote, votesOn } from '../lib/app.svelte';
  import { toast } from '../lib/app.svelte';

  /** "Could these two be the same animal?" Anyone can answer; the answer travels with the cases on the next sync. */
  let { a, b }: { a: string; b: string } = $props();

  const t = $derived(votesOn(a, b));

  async function pick(val: 1 | -1) {
    const next = t.me === val ? 0 : val; // tapping your current answer takes it back
    try {
      await vote(a, b, next);
      if (next) toast('Gracias: tu voto viaja con los casos la próxima vez que compartas.', 4000);
    } catch {
      toast('No se pudo guardar el voto');
    }
  }
</script>

<div class="votes" role="group" aria-label="¿Es el mismo animal?">
  <span class="q">¿Es el mismo?</span>
  <button class="v up" class:on={t.me === 1} aria-pressed={t.me === 1} onclick={() => pick(1)}>
    Puede ser{#if t.up}<b>{t.up}</b>{/if}
  </button>
  <button class="v down" class:on={t.me === -1} aria-pressed={t.me === -1} onclick={() => pick(-1)}>
    No es{#if t.down}<b>{t.down}</b>{/if}
  </button>
</div>

<style>
  .votes {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
    padding: 0.3rem 0.1rem 0;
    font-size: 0.85rem;
  }
  .q {
    color: var(--muted);
    margin-right: auto;
  }
  .v {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2rem;
    padding: 0.15rem 0.7rem;
    border-radius: 99px;
    border: 1px solid var(--line);
    background: var(--card);
    color: inherit;
    font: inherit;
  }
  .v b {
    font-weight: 700;
  }
  .up.on {
    border-color: var(--found);
    color: var(--found);
  }
  .down.on {
    border-color: var(--danger);
    color: var(--danger);
  }
</style>
