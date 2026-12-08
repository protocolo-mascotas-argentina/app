<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { back } from '../lib/router.svelte';
  import { MAX_DAYS, ranking, type Rep } from '../lib/reputation';

  const rows = $derived(ranking(app.cases));
  const myRank = $derived(rows.findIndex((r) => r.au === app.pk));

  /** A steady colour per key, so the same author is easy to spot again. */
  const hue = (au: string) => [...au.slice(0, 8)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  /** Days always; counts only when not zero. "Difundidos" never applies to your own cases. */
  const detail = (r: Rep) =>
    [
      plural(r.days, 'día', 'días'),
      r.L && plural(r.L, 'perdido', 'perdidos'),
      r.F && plural(r.F, 'encontrado', 'encontrados'),
      r.S && plural(r.S, 'avistado', 'avistados'),
      r.shared && plural(r.shared, 'difundido', 'difundidos'),
    ]
      .filter(Boolean)
      .join(' · ');
</script>

<header class="bar">
  <button class="icon" onclick={back} aria-label="Volver">‹</button>
  <h1>Ranking de reputación</h1>
</header>

<p class="help">
  Armado con los casos firmados que tiene este teléfono, así que cada teléfono ve su propio ranking.
  {#if myRank >= 0}Estás en el puesto <b>#{myRank + 1}</b> de {rows.length}.{/if}
</p>

{#if !rows.length}
  <p class="empty">Todavía no hay casos de personas en este teléfono. Cargá uno o compartí con otro teléfono.</p>
{:else}
  <ol>
    {#each rows as r, k (r.au)}
      {@const me = r.au === app.pk}
      <li class:me>
        <span class="pos" class:top={k < 3}>{k < 3 ? ['🥇', '🥈', '🥉'][k] : k + 1}</span>
        <span class="av" style="--h:{hue(r.au)}" aria-hidden="true">{r.au.slice(0, 2).toUpperCase()}</span>
        <span class="who">
          <b>{me ? 'Vos' : r.au.slice(0, 10) + '…'}</b>
          <small>{detail(r)}</small>
        </span>
        <span class="pts"><b>{r.points}</b><small>pts</small></span>
      </li>
    {/each}
  </ol>
{/if}

<details>
  <summary>¿Cómo se calcula?</summary>
  <ul>
    <li><b>1 punto por semana activa</b>, desde su primer caso hasta su último cambio (como mucho {MAX_DAYS / 7 | 0} en un año).</li>
    <li><b>3 por perdido, 5 por encontrado, 2 por avistado</b> publicado.</li>
    <li><b>2 por caso difundido:</b> casos suyos que te llegaron pasando por otro teléfono, o sea que alguien más los compartió.</li>
  </ul>
  <p>Es una guía, no una garantía: cualquiera puede crear una identidad nueva. Verificá siempre antes de entregar o recibir un animal.</p>
</details>

<style>
  .help,
  .empty {
    color: var(--muted);
    font-size: 0.9rem;
    margin: 0 0 0.9rem;
  }
  ol {
    list-style: none;
    margin: 0 0 1rem;
    padding: 0;
    display: grid;
    gap: 0.45rem;
  }
  ol li {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.65rem 0.75rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
  }
  ol li.me {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--card));
  }
  .pos {
    width: 1.6rem;
    flex: none;
    text-align: center;
    font-weight: 700;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .pos.top {
    font-size: 1.3rem;
  }
  .av {
    width: 2.2rem;
    height: 2.2rem;
    flex: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 0.75rem;
    font-weight: 700;
    color: #fff;
    background: hsl(var(--h) 55% 42%);
  }
  .who {
    flex: 1;
    min-width: 0;
    display: grid;
  }
  .who b {
    font-family: ui-monospace, monospace;
    font-size: 0.9rem;
  }
  li.me .who b {
    font-family: inherit;
  }
  .who small,
  .pts small {
    color: var(--muted);
    font-size: 0.78rem;
  }
  .pts {
    display: grid;
    justify-items: end;
    line-height: 1.1;
  }
  .pts b {
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
  }
  details {
    padding: 0.8rem 0.9rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
    font-size: 0.9rem;
  }
  summary {
    font-weight: 600;
    cursor: pointer;
  }
  details ul {
    margin: 0.6rem 0;
    padding-left: 1.1rem;
    display: grid;
    gap: 0.35rem;
  }
  details p {
    margin: 0;
    color: var(--muted);
  }
</style>
