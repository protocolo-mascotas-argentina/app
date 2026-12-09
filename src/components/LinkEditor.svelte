<script lang="ts">
  import { onMount } from 'svelte';
  import { addLink, cleanLink, clipboardLink, clipboardReadable, linkSite, MAX_LINKS } from '../lib/links';

  /** The links of a case being edited (links.ts). onchange gets every new list, already clean. */
  let { links = $bindable([]), onchange }: { links?: string[]; onchange?: (list: string[]) => void } = $props();

  let draft = $state('');
  let error = $state('');
  let offer = $state<string | null>(null); // a link found on the clipboard, offered once

  function set(list: string[]) {
    links = list;
    onchange?.(list);
  }

  function add(raw: string) {
    const r = addLink(links, raw);
    error = r.error ?? '';
    if (r.error) return false;
    set(r.list);
    draft = '';
    if (offer && r.list.includes(offer)) offer = null;
    return true;
  }

  // Where reading the clipboard needs no prompt (Chrome, once allowed), a link copied in another app is offered as
  // soon as the editor opens. Elsewhere "Pegar" reads it on a tap, which is when browsers allow it.
  onMount(() => {
    void (async () => {
      if (links.length >= MAX_LINKS || !(await clipboardReadable())) return;
      const l = await clipboardLink();
      if (l && !links.includes(l)) offer = l;
    })();
  });

  async function paste() {
    error = '';
    const l = await clipboardLink();
    if (l) add(l);
    else error = 'No hay un link copiado, o el navegador no dejó leerlo. Pegalo en el campo con mantener apretado → Pegar.';
  }

  function onkey(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // inside the case form, Enter would save the whole case
    if (draft.trim()) add(draft);
  }
</script>

{#if links.length}
  <ul class="links">
    {#each links as l, i (l)}
      {@const s = linkSite(l)}
      <li>
        <span class="tag" class:other={!s.platform}>{s.platform?.tag ?? '🔗'}</span>
        <span class="what"><b>{s.platform?.label ?? s.host}</b><small>{l.replace(/^https:\/\//, '')}</small></span>
        <button type="button" class="icon" onclick={() => set(links.filter((_, j) => j !== i))} aria-label="Quitar link de {s.platform?.label ?? s.host}">×</button>
      </li>
    {/each}
  </ul>
{/if}

{#if offer}
  {@const s = linkSite(offer)}
  <div class="offer" role="status">
    <span>Copiaste un link de <b>{s.platform?.label ?? s.host}</b>. ¿Lo agregás?</span>
    <div class="row">
      <button type="button" class="btn small primary" onclick={() => offer && add(offer)}>Agregar</button>
      <button type="button" class="btn small ghost" onclick={() => (offer = null)}>No</button>
    </div>
  </div>
{/if}

{#if links.length < MAX_LINKS}
  <div class="add">
    <input
      type="url"
      inputmode="url"
      autocomplete="off"
      placeholder="https://www.facebook.com/…"
      aria-label="Link a un post sobre este caso"
      bind:value={draft}
      onkeydown={onkey}
      onpaste={(e) => {
        const t = e.clipboardData?.getData('text');
        if (t && cleanLink(t) && add(t)) e.preventDefault(); // a pasted link goes straight in
      }}
    />
    <button type="button" class="btn" onclick={() => (draft.trim() ? add(draft) : paste())}>{draft.trim() ? 'Agregar' : 'Pegar'}</button>
  </div>
{/if}
{#if error}<p class="help err" role="alert">{error}</p>{/if}

<style>
  .links {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--bg);
    min-width: 0;
  }
  .what {
    flex: 1;
    display: grid;
    min-width: 0;
  }
  .what small {
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    flex: none;
    display: inline-grid;
    place-items: center;
    min-width: 2rem;
    height: 1.6rem;
    padding: 0 0.3rem;
    border-radius: 6px;
    font-size: 0.72rem;
    font-weight: 700;
    background: var(--soft);
  }
  .tag.other {
    font-weight: 400;
  }
  .add {
    display: flex;
    gap: 0.4rem;
  }
  .add input {
    flex: 1;
    min-width: 0;
  }
  .offer {
    display: grid;
    gap: 0.4rem;
    padding: 0.5rem 0.7rem;
    border-left: 4px solid var(--accent);
    border-radius: 8px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .row {
    display: flex;
    gap: 0.4rem;
  }
  .err {
    color: var(--warn);
    margin: 0;
  }
</style>
