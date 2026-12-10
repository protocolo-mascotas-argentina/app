<script lang="ts">
  import { app, setTrust, toast } from '../lib/app.svelte';
  import { back } from '../lib/router.svelte';
  import { REASONS, ReportError, sendReport, type Reason } from '../lib/moderation';
  import { dropCase } from '../lib/provenance';
  import type { PetCase } from '../lib/types';

  /**
   * Reports a case I received to misionmascota.org (lib/moderation.ts): its text and small photos go only to the site,
   * whose team can remove it from every phone. Here it leaves at once, and can take its author with it.
   */
  let { c, onclose }: { c: PetCase; onclose: () => void } = $props();

  let reason = $state<Reason | ''>('');
  let note = $state('');
  let alsoBlock = $state(false);
  let busy = $state(false);

  async function send(e: SubmitEvent) {
    e.preventDefault();
    if (!reason) return;
    busy = true;
    try {
      const snap = $state.snapshot(c) as PetCase;
      await sendReport(snap, reason, note.trim());
      if (alsoBlock) await setTrust(snap.au, 'block');
      else await dropCase(snap);
      toast('Denuncia enviada. Ya no lo vas a ver; si el equipo lo quita, desaparece de todos los teléfonos.', 6000);
      back();
    } catch (err) {
      toast(err instanceof ReportError ? err.message : 'No se pudo enviar: revisá la conexión y probá de nuevo.', 6000);
    } finally {
      busy = false;
    }
  }
</script>

<form class="box report" onsubmit={send}>
  <h2>Denunciar este caso</h2>
  <p class="help">Lo revisa el equipo de misionmascota.org. Le llegan el texto del caso, sus fotos chicas y quién lo publicó, nada tuyo más que la clave de este teléfono.</p>
  <fieldset>
    {#each Object.entries(REASONS) as [k, label] (k)}
      <label class="opt"><input type="radio" name="reason" value={k} bind:group={reason} /> {label}</label>
    {/each}
  </fieldset>
  <label>
    Contanos más (opcional)
    <textarea bind:value={note} maxlength="1000" rows="2"></textarea>
  </label>
  <label class="opt"><input type="checkbox" bind:checked={alsoBlock} /> También bloquear a quien lo publicó (borra todos sus casos de este teléfono)</label>
  {#if !app.online}<p class="help">Necesitás conexión para denunciar. Mientras tanto podés bloquear a quien lo publicó desde su ficha.</p>{/if}
  <div class="row">
    <button class="btn primary" disabled={!reason || busy || !app.online}>{busy ? 'Enviando…' : 'Enviar denuncia'}</button>
    <button type="button" class="btn ghost" onclick={onclose}>Cancelar</button>
  </div>
</form>

<style>
  .report {
    margin-top: 1rem;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 0.4rem 0 0.8rem;
    display: grid;
    gap: 0.35rem;
  }
  .opt {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
  }
  label:not(.opt) {
    display: grid;
    gap: 0.3rem;
    margin-bottom: 0.6rem;
  }
</style>
