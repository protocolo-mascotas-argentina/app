<script lang="ts">
  /** Cases I follow, by my own status on each (docs/roles.md): a volunteer's board. Notes and statuses never leave the phone. */
  import CaseCard from '../components/CaseCard.svelte';
  import ViewToggle from '../components/ViewToggle.svelte';
  import { app, matchesOf, toast } from '../lib/app.svelte';
  import { MAX_WATCH, setWatch } from '../lib/follow';
  import { TRACK_ORDER, TRACK_STATUS, type TrackStatus } from '../lib/track';
  import type { PetCase } from '../lib/types';

  let only = $state<TrackStatus | 'none' | ''>('');
  const grid = $derived(app.settings.view === 'grid');
  const followed = $derived(app.cases.filter((c) => c.watch && !c.mine));
  const statusOf = (c: PetCase) => app.track[c.id]?.s ?? null;
  const count = (s: TrackStatus | 'none') => followed.filter((c) => (s === 'none' ? !statusOf(c) : statusOf(c) === s)).length;
  // Newest activity first: my last touch on it or its last change, whichever is later.
  const shown = $derived(
    followed
      .filter((c) => !only || (only === 'none' ? !statusOf(c) : statusOf(c) === only))
      .sort((a, b) => Math.max(b.t, app.track[b.id]?.t ?? 0) - Math.max(a.t, app.track[a.id]?.t ?? 0)),
  );
  const extra = (c: PetCase) => {
    const t = app.track[c.id];
    const m = matchesOf(c.id).length;
    return [
      c.st !== 'A' ? (c.st === 'R' ? 'Reunido' : 'Cerrado') : null,
      t?.s ? TRACK_STATUS[t.s] : null,
      m ? `${m} comparaci${m === 1 ? 'ón' : 'ones'}` : 'Sin comparaciones',
      t?.n ? `«${t.n.length > 60 ? t.n.slice(0, 60) + '…' : t.n}»` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };
  // Done with them: closed for me, or closed by their author.
  const done = $derived(followed.filter((c) => statusOf(c) === 'x' || c.st !== 'A'));
  async function dropDone() {
    const ids = await setWatch(done.map((c) => c.id), false);
    toast(`Dejaste de seguir ${ids.length} caso${ids.length === 1 ? '' : 's'}`, 6000, { label: 'Deshacer', run: () => void setWatch(ids, true) });
  }
</script>

<header class="bar"><h1>Casos que seguís</h1><ViewToggle /></header>

{#if !followed.length}
  <p class="none">Todavía no seguís ningún caso. Desde un caso, tocá «Seguir este caso», o en Casos, «Seguir todos» sobre una lista filtrada.</p>
{:else}
  <p class="count">{followed.length} de {MAX_WATCH} como máximo. Tus estados y notas solo los ves vos.</p>
  <div class="chips" role="group" aria-label="Estado">
    <button class:on={only === ''} onclick={() => (only = '')}>Todos</button>
    {#each TRACK_ORDER as s (s)}
      {@const n = count(s)}
      {#if n}<button class:on={only === s} onclick={() => (only = only === s ? '' : s)}>{TRACK_STATUS[s]} ({n})</button>{/if}
    {/each}
    {#if count('none')}<button class:on={only === 'none'} onclick={() => (only = only === 'none' ? '' : 'none')}>Sin estado ({count('none')})</button>{/if}
  </div>
  <div class="cards" class:grid>
    {#each shown as c (c.id)}<CaseCard {c} {grid} extra={extra(c)} />{/each}
  </div>
  {#if done.length}
    <button class="btn wide" onclick={dropDone}>Dejar de seguir los terminados ({done.length})</button>
    <p class="help">Los que marcaste «Cerrado para mí» y los que su autor ya cerró.</p>
  {/if}
{/if}

<style>
  .count {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0 0 0.5rem;
  }
  .chips {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    scrollbar-width: none;
    margin-bottom: 0.8rem;
  }
  .none {
    text-align: center;
    color: var(--muted);
  }
  .cards {
    margin-bottom: 1rem;
  }
</style>
