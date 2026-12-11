<script lang="ts">
  import { app, caseById, toast } from '../lib/app.svelte';
  import { confirmReunion, declineReunion, sides, waitingForMe, type Reunion } from '../lib/reunions';
  import { putCase } from '../lib/db';
  import { signCase } from '../lib/wire';
  import { closeOnSite } from '../lib/publish';
  import { countClosed } from '../lib/stats';
  import PersonChip from './PersonChip.svelte';
  import type { PetCase } from '../lib/types';

  /**
   * "Dicen que tu caso se reencontró con…: ¿confirmás?" (reunions.ts). Someone whose case matched one of mine says we
   * found each other through it. Sí adds my signature, and offers to close my case as reunited; No hides it for good.
   * With caseId, only the questions about that case (its page); without, all of them (Home).
   */
  let { caseId = '', compact = false }: { caseId?: string; compact?: boolean } = $props();

  const asks = $derived(waitingForMe(app.reunions, app.pk, app.reunionNo).filter((r) => !caseId || sides(r, app.pk).mine === caseId));
  let busy = $state(false);
  let closeNext = $state<PetCase | null>(null); // my case, after Sí, if still open

  const title = (c: PetCase | undefined) => (c ? c.name?.trim() || (c.sp === 'C' ? 'un gato' : 'un perro') : 'un caso que no está en este teléfono');

  async function yes(r: Reunion) {
    busy = true;
    try {
      await confirmReunion(r.p);
      const mine = caseById(sides(r, app.pk).mine);
      if (mine?.st === 'A') closeNext = mine;
      else toast('Confirmado. El reencuentro cuenta para las dos partes.');
    } catch {
      toast('No se pudo guardar. Probá de nuevo.');
    } finally {
      busy = false;
    }
  }

  async function closeMine() {
    const c = closeNext;
    if (!c) return;
    closeNext = null;
    await putCase(await signCase({ ...($state.snapshot(c) as PetCase), st: 'R', v: c.v + 1, t: Date.now() }));
    void countClosed('R');
    toast('¡Qué alegría! Confirmado y cerrado como reunido.');
    void closeOnSite(c.id, 'R').catch(() => {});
  }
</script>

{#if closeNext}
  <div class="ask" class:compact>
    <p><b>Confirmado. ¿Cerramos tu caso como reunido?</b></p>
    <div class="row">
      <button class="btn primary small" onclick={closeMine}>Sí, cerrarlo</button>
      <button class="btn ghost small" onclick={() => (closeNext = null)}>Todavía no</button>
    </div>
  </div>
{/if}
{#each asks as r (r.p)}
  {@const s = sides(r, app.pk)}
  <div class="ask" class:compact>
    <p>
      <b>Dicen que tu caso de <a href="#/caso/{encodeURIComponent(s.mine)}">{title(caseById(s.mine))}</a> se reencontró con
        <a href="#/caso/{encodeURIComponent(s.other)}">{title(caseById(s.other))}</a>. ¿Confirmás?</b>
    </p>
    {#if !compact}
      <p class="help">Lo dice <PersonChip pk={s.them} link />. Si confirmás, el reencuentro queda firmado por las dos partes y cuenta para las dos, y para quienes votaron «Puede ser» antes.</p>
    {/if}
    <div class="row">
      <button class="btn primary small" onclick={() => yes(r)} disabled={busy}>Sí, confirmo</button>
      <button class="btn ghost small" onclick={() => declineReunion(r.p)} disabled={busy}>No es así</button>
    </div>
  </div>
{/each}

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
