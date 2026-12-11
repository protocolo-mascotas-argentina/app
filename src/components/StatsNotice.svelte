<script lang="ts">
  import { app, statsSeen, updateSettings } from '../lib/app.svelte';
  import { go } from '../lib/router.svelte';

  /**
   * One-time notice for phones that had the app before usage statistics existed (docs/stats.md). Nothing is sent
   * until it was shown and answered; new installs read the same in the intro.
   */
  let busy = $state(false);
  async function ok() {
    busy = true;
    await statsSeen();
  }
  async function off() {
    busy = true;
    await updateSettings({ stats: false });
    await statsSeen();
  }
</script>

{#if app.ready && app.settings.introSeen && app.settings.stats && !app.statsTold}
  <div class="ask">
    <p><b>Ahora la app manda estadísticas de uso a Misión Mascota</b></p>
    <p class="help">Una vez por día: cuántas veces la usaste, cuántos casos tenés y cuántos pasaron de teléfono en teléfono, y tu zona aproximada (provincia y un área de unos 30 km). Sin tu nombre, tus contactos, tu clave ni tu ubicación exacta; los casos van con un código que no se puede leer. Sirve para saber cuánto crece la red y por dónde circulan los casos.</p>
    <div class="row">
      <button class="btn primary small" onclick={ok} disabled={busy}>Entendido</button>
      <button class="btn ghost small" onclick={off} disabled={busy}>Apagar</button>
      <button class="btn ghost small" onclick={() => go('ajustes?seccion=estadisticas')} disabled={busy}>Ver qué se envía</button>
    </div>
  </div>
{/if}

<style>
  .ask {
    padding: 0.8rem 0.9rem;
    margin: 0 0 1rem;
    border-radius: 12px;
    border-left: 4px solid var(--accent, var(--found));
    background: var(--card);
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
