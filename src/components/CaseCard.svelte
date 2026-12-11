<script lang="ts">
  import Photo from './Photo.svelte';
  import SexIcon from './SexIcon.svelte';
  import { KIND_TAG, SPECIES, SIZE, COLOR_BY_HEX, STATUS } from '../lib/vocab';
  import type { PetCase } from '../lib/types';
  import { app, isChecked } from '../lib/app.svelte';
  import { linkTags, sameLinkCases } from '../lib/links';
  import { fichaId } from '../lib/linked';
  import { keepSoon } from '../lib/foster';
  import { today } from '../lib/geo';

  let { c, score, extra, grid = false }: { c: PetCase; score?: number; extra?: string; grid?: boolean } = $props();

  const when = $derived(new Date(c.date + 'T12:00').toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }));
  const mmn = $derived(fichaId(c.url));
  const checked = $derived(!c.mine && isChecked(c.id));
  const tags = $derived(linkTags(c));
  const dupe = $derived(sameLinkCases(c, app.cases).length > 0);
  // My name for the author, only when I gave one: cards stay short for everyone else.
  const who = $derived(!c.mine && app.contacts[c.au]?.name ? app.contacts[c.au] : null);
  const held = $derived(c.mine && c.st === 'A' ? app.reach[c.id]?.now : undefined);
  const place = $derived([c.zone, c.city, c.state === 'Ciudad Autónoma de Buenos Aires' ? 'CABA' : c.state].filter(Boolean).slice(0, 2).join(', '));
</script>

<a class="card" class:grid class:checked href="#/caso/{encodeURIComponent(c.id)}">
  <div class="pic"><Photo {c} /></div>
  <div class="body">
    <div class="top">
      <span class="kind k{c.kind}">{KIND_TAG[c.kind]}</span>
      {#if mmn}<span class="st mmn" title="Publicación en misionmascota.org">MMN #{mmn}</span>{/if}
      {#if c.st !== 'A'}<span class="st">{STATUS[c.st]}</span>{/if}
      {#if c.kind === 'F' && c.st === 'A' && keepSoon(c, today())}<span class="st urgent" title="Quien lo cuida puede tenerlo poco tiempo más">Tránsito por vencer</span>{/if}
      {#if c.kind === 'F' && c.st === 'A' && c.adopt}<span class="st" title="Busca hogar si no aparece su familia">Busca hogar</span>{/if}
      {#if dupe}<span class="st urgent" title="Otro caso del mismo tipo tiene el mismo link">¿Duplicado?</span>{/if}
      {#if checked}<span class="chk" title="Revisado"><svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" /></svg>Revisado</span>{/if}
      {#if held}<span class="st" title="Teléfonos que guardan tu caso, la semana pasada">📱 {held}</span>{/if}
      {#if score != null}<span class="score">{score}%</span>{/if}
    </div>
    <strong><SexIcon sex={c.sex} />{c.name || SPECIES[c.sp]}{c.size ? ` · ${SIZE[c.size]}` : ''}</strong>
    <div class="meta">
      <span class="dots">
        {#each c.colors as hex}<i style:background={hex} title={COLOR_BY_HEX.get(hex)?.name}></i>{/each}
      </span>
      {when}{place ? ` · ${place}` : ''}
      {#if tags.length}<span class="lk" title="También publicado en otros sitios">{#each tags as t}<b>{t}</b>{/each}</span>{/if}
    </div>
    {#if who}<div class="who">por {who.name}{#if who.trust} <b title="De confianza">✓</b>{/if}</div>{/if}
    {#if extra}<div class="extra">{extra}</div>{/if}
  </div>
</a>

<style>
  .who {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .who b {
    color: var(--brand);
  }
  .card {
    display: grid;
    grid-template-columns: 72px 1fr;
    gap: 0.75rem;
    padding: 0.6rem;
    border-radius: 14px;
    background: var(--card);
    color: inherit;
    text-decoration: none;
    border: 1px solid var(--line);
    content-visibility: auto;
    contain-intrinsic-size: auto 92px;
  }
  /* Already looked at: faded and greyed, so the eye skips it but it stays findable. */
  .card.checked {
    background: color-mix(in srgb, var(--card) 55%, var(--bg));
  }
  .card.checked > * {
    filter: saturate(0.15);
    opacity: 0.55;
  }
  .chk {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    font-size: 0.72rem;
    padding: 0.05rem 0.4rem;
    border-radius: 99px;
    background: var(--soft);
    color: var(--text);
  }
  .card:active {
    background: var(--soft);
  }
  .pic {
    width: 72px;
  }
  .body {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    justify-content: center;
  }
  .top {
    display: flex;
    gap: 0.35rem;
    align-items: center;
  }
  strong {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta,
  .extra {
    font-size: 0.85rem;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .extra {
    color: var(--text);
  }
  .dots {
    display: inline-flex;
    gap: 2px;
    vertical-align: -1px;
    margin-right: 0.3rem;
  }
  .dots i {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    border: 1px solid rgb(0 0 0 / 0.25);
  }
  .lk {
    display: inline-flex;
    gap: 2px;
    margin-left: 0.35rem;
    vertical-align: 1px;
  }
  .lk b {
    font-size: 0.6rem;
    padding: 0 0.25rem;
    border-radius: 4px;
    background: var(--soft);
    color: var(--text);
  }
  .score {
    margin-left: auto;
    font-weight: 700;
    color: var(--accent);
  }
  /* Photo view: picture on top, full width of the tile. */
  .grid {
    grid-template-columns: 1fr;
    gap: 0;
    padding: 0;
    overflow: hidden;
    contain-intrinsic-size: auto 280px;
  }
  .grid .pic {
    width: 100%;
  }
  .grid .pic :global(img),
  .grid .pic :global(.none) {
    border-radius: 0;
  }
  .grid .body {
    padding: 0.5rem 0.6rem 0.6rem;
    justify-content: flex-start;
  }
  .grid .extra {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .st {
    font-size: 0.72rem;
    padding: 0.05rem 0.4rem;
    border-radius: 99px;
    background: var(--soft);
  }
  .st.urgent {
    background: color-mix(in srgb, var(--warn) 25%, var(--card));
  }
</style>
