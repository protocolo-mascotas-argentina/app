<script lang="ts">
  import { asksAbout, beat, isDue, nextAsk, wording } from '../lib/heartbeat';
  import { toast } from '../lib/app.svelte';
  import type { PetCase } from '../lib/types';

  /**
   * The weekly question on one of my open lost or found cases. compact: one row for the home list, only when due.
   * Otherwise (case page) the question when due, opened from its notification, or when the case stopped travelling;
   * and a line saying when it was last confirmed in between.
   */
  let { c, compact = false, focus = false, onclose }: {
    c: PetCase;
    compact?: boolean;
    focus?: boolean;
    onclose?: (st: 'R' | 'I') => void;
  } = $props();

  let busy = $state(false);
  let el = $state<HTMLElement | null>(null);
  const now = Date.now();
  const w = $derived(wording(c));
  const stopped = $derived(c.exp < now);
  const ask = $derived(asksAbout(c) && (isDue(c, now) || stopped || focus));
  const day = (ms: number) => new Date(ms).toLocaleDateString('es-AR', { day: 'numeric', month: 'long' });
  const ago = (ms: number) => {
    const d = Math.floor((now - ms) / 86400000);
    return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `hace ${d} días`;
  };

  $effect(() => {
    if (focus && el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  async function yes() {
    busy = true;
    try {
      await beat($state.snapshot(c) as PetCase);
      toast(c.kind === 'L' ? 'Gracias. Tu caso sigue activo y viaja con lo que compartas.' : 'Gracias. El caso sigue activo y viaja con lo que compartas.', 4500);
    } catch {
      toast('No se pudo guardar. Probá de nuevo.');
    } finally {
      busy = false;
    }
  }
</script>

{#if asksAbout(c)}
  {#if compact}
    {#if isDue(c, now) || stopped}
      <div class="ask compact" class:lost={c.kind === 'L'}>
        <p>{w.question}</p>
        <div class="row">
          <button class="btn primary small" onclick={yes} disabled={busy}>{w.yes}</button>
          <a class="btn ghost small" href="#/caso/{encodeURIComponent(c.id)}?latido=no">Otra respuesta</a>
        </div>
      </div>
    {/if}
  {:else if ask}
    <section class="ask" class:lost={c.kind === 'L'} bind:this={el} aria-live="polite">
      <h2>{w.question}</h2>
      <p class="help">
        {#if stopped}
          Tu caso dejó de viajar entre teléfonos el {day(c.exp)}. Confirmá para que vuelva a circular.
        {:else}
          Lo confirmaste por última vez {ago(c.t)}. Confirmarlo cada semana mantiene tu caso viajando entre teléfonos{c.url ? ' y activo en misionmascota.org' : ''}.
        {/if}
      </p>
      <div class="row">
        <button class="btn primary" onclick={yes} disabled={busy}>{w.yes}</button>
        <button class="btn" onclick={() => onclose?.('R')} disabled={busy}>{w.reunited}</button>
        <button class="btn ghost" onclick={() => onclose?.('I')} disabled={busy}>{w.gaveUp}</button>
      </div>
    </section>
  {:else}
    <p class="help beat">
      Confirmado {ago(c.t)}. Te volvemos a preguntar el {day(nextAsk(c))}; viaja entre teléfonos hasta el {day(c.exp)}.
    </p>
  {/if}
{/if}

<style>
  .ask {
    display: grid;
    gap: 0.6rem;
    padding: 0.9rem;
    border-radius: 14px;
    background: color-mix(in srgb, var(--found) 10%, var(--card));
    border: 1px solid color-mix(in srgb, var(--found) 40%, var(--line));
  }
  .ask.lost {
    background: color-mix(in srgb, var(--lost) 8%, var(--card));
    border-color: color-mix(in srgb, var(--lost) 35%, var(--line));
  }
  .ask h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  .ask p {
    margin: 0;
  }
  .ask.compact {
    padding: 0.6rem 0.75rem;
    gap: 0.45rem;
    margin-bottom: 0.5rem;
  }
  .ask.compact p {
    font-weight: 600;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .beat {
    margin: 0;
  }
</style>
