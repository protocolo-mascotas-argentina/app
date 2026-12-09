<script lang="ts">
  import { app, setTrust, toast } from '../lib/app.svelte';
  import { summarize, undoAuthorInSession, undoSession, MANY_NEW, type Session } from '../lib/provenance';
  import { nameOf } from '../lib/contacts';
  import PersonChip from './PersonChip.svelte';

  /** What one exchange brought, per author, with undo and block (docs/trust.md, phase 1). */
  let { session, compact = false }: { session: Session; compact?: boolean } = $props();

  const rows = $derived(summarize(session, app.cases, app.pk));
  const total = $derived(rows.reduce((n, r) => n + r.ids.length, 0));
  let confirmBlock = $state('');
  let confirmAll = $state(false);
  let busy = $state(false);

  const casos = (n: number) => `${n} caso${n === 1 ? '' : 's'}`;
  const from = $derived(
    session.k === 'peer' ? `de ${nameOf(session.p!, app.contacts)}, en persona` : session.k === 'file' ? `en un archivo firmado por ${nameOf(session.p!, app.contacts)}` : 'de un teléfono sin identificar',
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
  const block = (au: string) => run(() => setTrust(au, 'block'), (n) => `Bloqueada: se borraron ${casos(n)} y no vas a recibir más de esa persona.`);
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
          <span class="who">
            <PersonChip pk={r.au} link />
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
    grid-template-columns: 1fr;
    gap: 0.4rem 0.6rem;
    align-items: center;
    padding: 0.5rem;
    border-radius: 12px;
    border: 1px solid var(--line);
  }
  li.warn {
    border-color: var(--accent);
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
