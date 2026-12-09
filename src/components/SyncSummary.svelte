<script lang="ts">
  import { app, toast } from '../lib/app.svelte';
  import { blockAuthor, summarize, undoAuthorInSession, undoSession, MANY_NEW, type Session } from '../lib/provenance';

  /** What one exchange brought, per author, with undo and block (docs/trust.md, phase 1). */
  let { session, compact = false }: { session: Session; compact?: boolean } = $props();

  const rows = $derived(summarize(session, app.cases, app.pk));
  const total = $derived(rows.reduce((n, r) => n + r.ids.length, 0));
  let confirmBlock = $state('');
  let confirmAll = $state(false);
  let busy = $state(false);

  /** A steady colour per key, so the same person is easy to spot again. */
  const hue = (au: string) => [...au.slice(0, 8)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7);
  const short = (pk: string) => pk.slice(0, 6);
  const casos = (n: number) => `${n} caso${n === 1 ? '' : 's'}`;
  const from = $derived(
    session.k === 'peer' ? `del teléfono ${short(session.p!)}` : session.k === 'file' ? `en un archivo firmado por ${short(session.p!)}` : 'de un teléfono sin identificar',
  );

  async function run(fn: () => Promise<number>, done: (n: number) => string) {
    busy = true;
    try {
      toast(done(await fn()));
    } catch {
      toast('No se pudo completar');
    } finally {
      busy = false;
      confirmBlock = '';
      confirmAll = false;
    }
  }

  const undoOne = (au: string) => run(() => undoAuthorInSession(session.s, au), (n) => `Deshecho: se borraron ${casos(n)}. No vuelven aunque otro teléfono los mande.`);
  const block = (au: string) => run(() => blockAuthor(au), (n) => `Bloqueada: se borraron ${casos(n)} y no vas a recibir más de esa persona.`);
  const undoAll = () => run(() => undoSession(session.s), (n) => `Deshecho: se borraron ${casos(n)}. No vuelven aunque otro teléfono los mande.`);
</script>

{#if rows.length}
  <section class="box sum">
    {#if !compact}
      <h2>Quién los publicó</h2>
      <p class="help">{casos(total)} nuevo{total === 1 ? '' : 's'} {from}. Si algo no corresponde, deshacelo o bloqueá a quien lo publicó.</p>
    {/if}
    <ul>
      {#each rows as r (r.au)}
        <li class:warn={r.many}>
          <span class="av" style="--h:{hue(r.au)}" aria-hidden="true">{r.au.slice(0, 2).toUpperCase()}</span>
          <span class="who">
            <b>Persona <code>{short(r.au)}</code></b>
            <small>
              {casos(r.ids.length)}{#if r.isNew} · primera vez que te llega algo suyo{/if}
              {#if r.many}<br /><strong>Muchos casos de golpe (más de {MANY_NEW}): revisalos.</strong>{/if}
            </small>
          </span>
          <span class="acts">
            <button class="btn small" disabled={busy} onclick={() => undoOne(r.au)}>Deshacer</button>
            {#if confirmBlock === r.au}
              <button class="btn small danger" disabled={busy} onclick={() => block(r.au)}>¿Bloquear y borrar todo?</button>
            {:else}
              <button class="btn small ghost" disabled={busy} onclick={() => (confirmBlock = r.au)}>Bloquear</button>
            {/if}
          </span>
        </li>
      {/each}
    </ul>
    {#if confirmAll}
      <button class="btn small danger" disabled={busy} onclick={undoAll}>¿Borrar los {casos(total)}?</button>
      <button class="btn small ghost" onclick={() => (confirmAll = false)}>No</button>
    {:else}
      <button class="btn small" disabled={busy} onclick={() => (confirmAll = true)}>Deshacer todo</button>
    {/if}
    <p class="help">Deshacer no toca tus casos ni los que seguís.</p>
  </section>
{/if}

<style>
  .sum {
    margin-top: 1rem;
    text-align: left;
  }
  ul {
    list-style: none;
    margin: 0 0 0.8rem;
    padding: 0;
    display: grid;
    gap: 0.6rem;
  }
  li {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.4rem 0.6rem;
    align-items: center;
    padding: 0.5rem;
    border-radius: 12px;
    border: 1px solid var(--line);
  }
  li.warn {
    border-color: var(--accent);
  }
  .av {
    width: 2.2rem;
    height: 2.2rem;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 0.8rem;
    font-weight: 700;
    color: #fff;
    background: hsl(var(--h) 55% 45%);
  }
  .who {
    display: grid;
  }
  .who small {
    color: var(--muted);
  }
  .who strong {
    color: var(--accent);
  }
  .acts {
    grid-column: 1 / -1;
    display: flex;
    gap: 0.4rem;
    justify-content: flex-end;
    flex-wrap: wrap;
  }
  .danger {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
</style>
