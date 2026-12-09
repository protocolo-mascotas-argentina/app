<script lang="ts">
  import { app } from '../lib/app.svelte';
  import { back } from '../lib/router.svelte';
  import { LEVEL_LABEL, levelOf, nameOf, verifyCode } from '../lib/contacts';
  import PersonChip from '../components/PersonChip.svelte';

  /** My contacts: named or trusted keys first, then keys I only met in person. Local only (contacts.ts). */
  let q = $state('');

  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const rows = $derived(
    Object.entries(app.contacts)
      .filter(([pk]) => pk !== app.pk)
      .map(([pk, c]) => ({ pk, c, n: app.cases.filter((x) => x.au === pk).length }))
      .filter((r) => !q || norm(r.c.name + ' ' + r.c.note + ' ' + verifyCode(r.pk)).includes(norm(q))),
  );
  const named = $derived(rows.filter((r) => r.c.name || r.c.trust || r.c.verified || r.c.note).sort((a, b) => nameOf(a.pk, app.contacts).localeCompare(nameOf(b.pk, app.contacts), 'es')));
  const metOnly = $derived(rows.filter((r) => !(r.c.name || r.c.trust || r.c.verified || r.c.note)).sort((a, b) => (b.c.met ?? 0) - (a.c.met ?? 0)));
  const day = (t: number) => new Date(t).toLocaleDateString('es-AR', { dateStyle: 'short' });
</script>

<header class="bar">
  <button class="icon" onclick={back} aria-label="Volver">‹</button>
  <h1>Contactos</h1>
</header>

<section class="box">
  <h2>Tu código de verificación</h2>
  <p class="code">{verifyCode(app.pk)}</p>
  <p class="help">Para que alguien te verifique: abre tu ficha en su teléfono y compara este código con el que ve ahí.</p>
</section>

<p class="help">Los nombres y la confianza los ves solo vos: no viajan con tus casos. Para agregar a alguien, tocá quién publicó un caso o, después de compartir en persona, ponele un nombre.</p>

{#if Object.keys(app.contacts).length > 8}
  <input class="search" type="search" bind:value={q} placeholder="Buscar por nombre, nota o código" />
{/if}

{#if named.length}
  <ul>
    {#each named as r (r.pk)}
      {@const lvl = levelOf(r.c)}
      <li>
        <a href="#/persona/{encodeURIComponent(r.pk)}">
          <PersonChip pk={r.pk} />
          <small>{lvl ? LEVEL_LABEL[lvl] : ''}{r.n ? ` · ${r.n} caso${r.n === 1 ? '' : 's'}` : ''}{app.blocked.has(r.pk) ? ' · bloqueada' : ''}</small>
        </a>
      </li>
    {/each}
  </ul>
{:else if !metOnly.length}
  <p class="empty">Todavía no tenés contactos.</p>
{/if}

{#if metOnly.length}
  <h2 class="sub">Vistos en persona, sin nombre</h2>
  <ul>
    {#each metOnly as r (r.pk)}
      <li>
        <a href="#/persona/{encodeURIComponent(r.pk)}">
          <PersonChip pk={r.pk} />
          <small>{r.c.met ? `Compartieron el ${day(r.c.met)}` : ''}{r.n ? ` · ${r.n} caso${r.n === 1 ? '' : 's'}` : ''}</small>
        </a>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .code {
    font: 700 1.35rem/1.3 ui-monospace, monospace;
    letter-spacing: 0.05em;
    margin: 0.2rem 0 0.4rem;
  }
  .search {
    width: 100%;
    margin: 0.4rem 0 0.8rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }
  li a {
    display: grid;
    gap: 0.2rem;
    padding: 0.6rem;
    border-radius: 12px;
    border: 1px solid var(--line);
    background: var(--card);
    color: inherit;
    text-decoration: none;
  }
  li small {
    color: var(--muted);
  }
  .sub {
    font-size: 1rem;
    margin: 1.2rem 0 0.6rem;
  }
  .empty {
    color: var(--muted);
    text-align: center;
  }
</style>
