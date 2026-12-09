<script lang="ts">
  import { adoptDue } from '../lib/foster';
  import { app, declineAdopt, setAdopt, toast } from '../lib/app.svelte';
  import { today } from '../lib/geo';
  import type { PetCase } from '../lib/types';

  /**
   * "¿Busca hogar?" on one of my found cases a month after it was found with no family yet (docs/roles.md). Only the
   * keeper decides; the case stays a found case and keeps being compared with lost ones either way.
   */
  let { c, compact = false }: { c: PetCase; compact?: boolean } = $props();
  let busy = $state(false);
  const who = $derived(c.name?.trim() || (c.sp === 'C' ? 'El gato' : 'El perro'));

  async function yes() {
    busy = true;
    try {
      await setAdopt($state.snapshot(c) as PetCase, true);
      toast('Listo: el caso ahora dice que busca hogar. Sigue comparándose con los perdidos.', 5000);
    } catch {
      toast('No se pudo guardar. Probá de nuevo.');
    } finally {
      busy = false;
    }
  }
</script>

{#if adoptDue(c, app.adoptNo, today())}
  <div class="ask" class:compact>
    <p><b>{who} lleva más de un mes sin que aparezca su familia. ¿Busca hogar?</b></p>
    {#if !compact}<p class="help">Si decís que sí, el caso lo muestra a quienes lo vean, y sigue buscando a su familia igual. Podés cambiarlo cuando quieras desde Editar.</p>{/if}
    <div class="row">
      <button class="btn primary small" onclick={yes} disabled={busy}>Sí, busca hogar</button>
      <button class="btn ghost small" onclick={() => declineAdopt(c.id)} disabled={busy}>Todavía no</button>
    </div>
  </div>
{/if}

<style>
  .ask {
    padding: 0.8rem 0.9rem;
    margin-bottom: 1rem;
    border-radius: 12px;
    border-left: 4px solid var(--found);
    background: var(--card);
  }
  .ask.compact {
    margin-bottom: 0.6rem;
  }
  .ask p {
    margin: 0 0 0.5rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
</style>
