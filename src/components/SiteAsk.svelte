<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { getPublication, siteConfig, siteNudge, siteSkipped, skipSite, type SiteNudge } from '../lib/publish';
  import type { PetCase } from '../lib/types';

  /**
   * One row on the home list for a lost or found case of mine that is not on misionmascota.org yet: what is missing
   * for the site to take it, that it is ready to send, or that the e-mailed code is still waiting. Saving a case on
   * the phone never publishes it on the site, and the reasons used to show only deep in the case page.
   */
  let { c }: { c: PetCase } = $props();

  let nudge = $state<SiteNudge | null>(null);

  $effect(() => {
    const snap = $state.snapshot(c) as PetCase; // again whenever the case changes (an edit fills a gap)
    const online = app.online;
    let live = true;
    void (async () => {
      const [pub, skip, cfg] = await Promise.all([getPublication(snap.id), siteSkipped(snap.id), online ? siteConfig() : null]);
      if (!live) return;
      const n = siteNudge(snap, pub, !!cfg?.accepting);
      nudge = skip && (n?.kind === 'missing' || n?.kind === 'ready') ? null : n;
    })();
    return () => (live = false);
  });

  const who = $derived(c.name?.trim() ? `«${c.name.trim()}»` : c.kind === 'L' ? 'Tu caso' : 'El caso que encontraste');
  const page = $derived(`#/caso/${encodeURIComponent(c.id)}?publicar=1`);

  async function skip() {
    await skipSite(c.id, true);
    nudge = null;
  }
</script>

{#if nudge}
  <div class="ask" class:warn={nudge.kind !== 'ready'} role="status">
    {#if nudge.kind === 'missing'}
      <p>
        <strong>{who} no está publicado en misionmascota.org.</strong>
        Falta: {nudge.gaps.map((g) => g.short).join(', ')}.
      </p>
      <div class="row">
        <a class="btn primary small" href="#/editar/{encodeURIComponent(c.id)}?falta={nudge.gaps[0].field}">Completar</a>
        <button class="btn ghost small" onclick={skip}>No publicarlo</button>
      </div>
    {:else if nudge.kind === 'ready'}
      <p><strong>{who} está listo para publicar en misionmascota.org.</strong> Ahí lo ven quienes buscan en la web.</p>
      <div class="row">
        <a class="btn primary small" href={page}>Publicar</a>
        <button class="btn ghost small" onclick={skip}>No publicarlo</button>
      </div>
    {:else if nudge.kind === 'code'}
      <p><strong>{who} todavía no está publicado:</strong> falta escribir el código que mandamos a {nudge.email}.</p>
      <div class="row"><a class="btn primary small" href={page}>Escribir el código</a></div>
    {:else}
      <p><strong>No se pudo publicar {who} en misionmascota.org:</strong> {nudge.why}</p>
      <div class="row"><a class="btn small" href={page}>Ver</a></div>
    {/if}
  </div>
{/if}

<style>
  .ask {
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem 0.8rem;
    margin-bottom: 0.6rem;
    border-radius: 12px;
    border: 1px solid var(--line);
    border-left: 4px solid var(--found);
    background: var(--card);
    font-size: 0.9rem;
  }
  .ask.warn {
    border-left-color: var(--warn);
    background: color-mix(in srgb, var(--warn) 10%, var(--card));
  }
  p {
    margin: 0;
  }
  .row {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
</style>
