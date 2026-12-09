<script lang="ts">
  import { untrack } from 'svelte';
  import CaseCard from '../components/CaseCard.svelte';
  import { app, setLinks, toast } from '../lib/app.svelte';
  import { cleanLink, linkSite, MAX_LINKS } from '../lib/links';
  import { back, go, route } from '../lib/router.svelte';

  /**
   * A link shared from another app (Instagram, Facebook, TikTok → Compartir → Misión Mascota; manifest share_target,
   * src/sw.js). Attaches it to one of my open cases, or starts a new case with it.
   */
  const raw = untrack(() => route.query.get('u') ?? '');
  const link = cleanLink(raw);
  const site = link ? linkSite(link) : null;
  const mine = $derived(app.cases.filter((c) => c.mine && c.src === 'me' && c.st === 'A'));
  // One open case: picked already, a tap away from saving. Several: the person picks.
  let pick = $state<string | null>(untrack(() => (mine.length === 1 ? mine[0].id : null)));
  let busy = $state(false);
  const chosen = $derived(mine.find((c) => c.id === pick) ?? null);
  const why = $derived(
    !chosen || !link ? '' : chosen.links?.includes(link) ? 'Ese caso ya tiene este link.' : (chosen.links?.length ?? 0) >= MAX_LINKS ? `Ese caso ya tiene ${MAX_LINKS} links, el máximo. Quitá alguno desde el caso.` : '',
  );

  async function attach() {
    if (!chosen || !link || why) return;
    busy = true;
    try {
      await setLinks(chosen, [...(chosen.links ?? []), link]);
      toast('Link agregado. Viaja con el caso cuando lo compartas.');
      go(`caso/${encodeURIComponent(chosen.id)}`);
    } catch {
      toast('No se pudo guardar. Probá de nuevo.');
    } finally {
      busy = false;
    }
  }
</script>

<header class="bar">
  <button class="icon" onclick={back} aria-label="Volver">‹</button>
  <h1>Agregar link</h1>
</header>

{#if !link}
  <p class="empty">Lo que compartiste no tiene un link que se pueda agregar a un caso.</p>
  {#if raw}<p class="help raw">{raw.slice(0, 300)}</p>{/if}
  <button class="btn wide" onclick={() => go('')}>Ir al inicio</button>
{:else}
  <section class="what">
    <p>Link de <b>{site?.platform?.label ?? site?.host}</b></p>
    <code>{link.replace(/^https:\/\//, '')}</code>
  </section>

  {#if mine.length}
    <h2>{mine.length === 1 ? '¿Lo agregás a tu caso?' : '¿A cuál de tus casos?'}</h2>
    <div class="list" role="radiogroup" aria-label="Tus casos abiertos">
      {#each mine as c (c.id)}
        <label class="opt" class:on={pick === c.id}>
          <input type="radio" name="case" value={c.id} bind:group={pick} />
          <CaseCard {c} />
        </label>
      {/each}
    </div>
    {#if why}<p class="help warn">{why}</p>{/if}
    <button class="btn primary wide" onclick={attach} disabled={!chosen || !!why || busy}>{busy ? 'Guardando…' : 'Agregar al caso'}</button>
    <p class="or">o</p>
  {:else}
    <p class="help">No tenés casos abiertos en este teléfono.</p>
  {/if}
  <button class="btn wide" onclick={() => go(`nuevo?link=${encodeURIComponent(link)}`)}>Crear un caso nuevo con este link</button>
{/if}

<style>
  .what {
    padding: 0.7rem 0.9rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
    margin: 0.8rem 0 1rem;
  }
  .what p {
    margin: 0 0 0.3rem;
  }
  .what code,
  .raw {
    word-break: break-all;
    font-size: 0.85rem;
  }
  .list {
    display: grid;
    gap: 0.5rem;
    margin-bottom: 0.8rem;
  }
  .opt {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 0.2rem;
    border-radius: 16px;
    border: 2px solid transparent;
  }
  .opt.on {
    border-color: var(--accent);
  }
  .opt :global(.card) {
    flex: 1;
    min-width: 0;
    pointer-events: none; /* the whole row picks; the card is not a link here */
  }
  .or {
    text-align: center;
    color: var(--muted);
    margin: 0.6rem 0;
  }
  .warn {
    color: var(--warn);
  }
</style>
