<script lang="ts">
  import { siteLink } from '../lib/sitelink';
  import { app, caseById, relay, setContact, toast } from '../lib/app.svelte';
  import { blockAuthor } from '../lib/provenance';
  import { CHANNEL_TYPES, MAX_CONTACT, format, href, parse, serialize, type Channel } from '../lib/contact';
  import { nameOf } from '../lib/contacts';
  import { makeKnock, markKnocksSeen, sendKnock, MAX_KNOCKS_PER_TARGET, MAX_NOTE, type Knock } from '../lib/knocks';
  import { MM_AUTHOR } from '../lib/wire';
  import { KIND, SPECIES } from '../lib/vocab';
  import type { PetCase } from '../lib/types';

  /**
   * Knocks on one case. On my case: the knocks people sent me, grouped by sender, each with a reply form that
   * reveals the channels I pick to that sender only. On someone else's case: a form to knock, and the thread.
   */
  let { c }: { c: PetCase } = $props();

  const here = $derived(app.knocks.filter((x) => x.c === c.id));
  const when = (t: number) => new Date(t).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });

  // Owner: one thread per sender.
  const threads = $derived.by(() => {
    if (!c.mine) return [];
    const by = new Map<string, Knock[]>();
    for (const x of here) {
      const who = x.au === app.pk ? x.re : x.re === null ? x.au : null;
      if (!who) continue; // someone else's reply on my case cannot exist; skip anything odd
      if (!by.has(who)) by.set(who, []);
      by.get(who)!.push(x);
    }
    return [...by.entries()].map(([who, list]) => ({ who, list, box: [...list].reverse().find((x) => x.au === who && x.body?.k)?.body?.k ?? null }));
  });
  // Finder: my knocks and the owner's replies to me.
  const mineThread = $derived(c.mine ? [] : here.filter((x) => x.au === app.pk || x.re === app.pk));
  const sentCount = $derived(here.filter((x) => x.au === app.pk && x.re === null).length);

  // Opening the case marks what was addressed to me as seen.
  $effect(() => {
    const keys = here.filter((x) => !x.seen && x.au !== app.pk && (x.re === app.pk || (c.mine && x.re === null))).map((x) => x.k);
    if (keys.length) void markKnocksSeen(keys);
  });

  // ── compose (knock or reply) ──
  const all: Channel[] = $derived([...app.channels.pub, ...app.channels.priv]);
  const isPriv = (i: number) => i >= app.channels.pub.length;
  let open = $state<string | null>(null); // '' = knock form, otherwise the sender being answered
  let picked = $state<boolean[]>([]);
  let note = $state('');
  let related = $state('');
  let busy = $state(false);
  const myCases = $derived(app.cases.filter((x) => x.mine && x.st === 'A'));

  function start(who: string) {
    open = who;
    note = '';
    // A knock offers my public channels ticked; a reply starts with nothing ticked, the owner chooses.
    picked = all.map((_, i) => who === '' && !isPriv(i));
    const m = app.matches.filter((r) => r.b === c.id && myCases.some((x) => x.id === r.a)).sort((a, b) => b.score - a.score)[0];
    related = who === '' && m ? m.a : '';
  }

  async function send(to?: { pk: string; box: Uint8Array }) {
    const contact = serialize(all.filter((_, i) => picked[i])) ?? '';
    if (contact.length > MAX_CONTACT) return toast('Los contactos elegidos no entran: quitá alguno.');
    if (!contact && !note.trim()) return toast(to ? 'Elegí qué contacto mostrarle o escribí algo.' : 'Elegí un contacto o escribí un mensaje.');
    busy = true;
    try {
      await sendKnock(await makeKnock($state.snapshot(c) as PetCase, { c: contact, n: note.trim(), m: related || null }, to));
      open = null;
      const { sent } = await relay(true);
      if (sent) toast(to ? 'Respuesta enviada por misionmascota.org. También viaja cuando compartas con otro teléfono.' : 'Aviso enviado por misionmascota.org: le llega al dueño cuando abra la app. También viaja cuando compartas con otro teléfono.', 6000);
      else toast(to ? 'Respuesta guardada: viaja la próxima vez que compartas con otro teléfono.' : 'Aviso guardado: viaja la próxima vez que compartas con otro teléfono, hasta llegar al dueño.', 6000);
    } catch (e) {
      toast((e as Error).message, 5000);
    } finally {
      busy = false;
    }
  }

  async function block(who: string) {
    await blockAuthor(who, c.id);
    await setContact(who, { trust: 0 });
    toast('Bloqueado: no vas a ver ni pasar más avisos, casos ni votos de esa persona');
  }
</script>

{#snippet channels(text: string)}
  {#each parse(text) as ch (format(ch))}
    {@const link = href(ch)}
    <li><small>{CHANNEL_TYPES[ch.type].label}</small> {#if link}<a href={link} target="_blank" rel="noopener">{ch.value}</a>{:else}{ch.value}{/if}</li>
  {/each}
{/snippet}

{#snippet message(x: Knock)}
  {@const rel = x.body?.m ? caseById(x.body.m) : undefined}
  <div class="msg" class:me={x.au === app.pk}>
    <p class="meta">{x.au === app.pk ? 'Vos' : x.re ? 'El dueño' : nameOf(x.au, app.contacts)} · {when(x.t)}{#if !x.seen && x.au !== app.pk} · <b>nuevo</b>{/if}</p>
    {#if x.body}
      {#if x.body.n}<p class="note">{x.body.n}</p>{/if}
      {#if x.body.c}<ul>{@render channels(x.body.c)}</ul>{/if}
      {#if x.body.m}
        <p class="help">Su caso: {#if rel}<a href="#/caso/{encodeURIComponent(rel.id)}">{SPECIES[rel.sp]} {KIND[rel.kind].toLowerCase()}{rel.name ? ` · ${rel.name}` : ''}</a>{:else}todavía no llegó a este teléfono{/if}</p>
      {/if}
    {:else}
      <p class="help">No se pudo abrir este aviso.</p>
    {/if}
  </div>
{/snippet}

{#snippet compose(to?: { pk: string; box: Uint8Array })}
  <div class="compose">
    {#if all.length}
      <p class="help">{to ? 'Qué contacto mostrarle (solo esta persona lo va a ver):' : 'Cómo te puede contactar el dueño (solo el dueño lo va a ver):'}</p>
      {#each all as ch, i (i + format(ch))}
        <label class="check"><input type="checkbox" bind:checked={picked[i]} /><span><small>{CHANNEL_TYPES[ch.type].label}{isPriv(i) ? ' · privado' : ''}</small> {ch.value}</span></label>
      {/each}
    {:else}
      <p class="help">No tenés contactos cargados. Agregalos en <a href="#/ajustes">Ajustes</a>, o escribí cómo contactarte en el mensaje.</p>
    {/if}
    <label>Mensaje <textarea bind:value={note} maxlength={MAX_NOTE} rows="3" placeholder={to ? 'Gracias por avisar…' : 'Creo que lo tengo yo, lo encontré en…'}></textarea></label>
    {#if !to && myCases.length}
      <label>Mi caso relacionado
        <select bind:value={related}>
          <option value="">Ninguno</option>
          {#each myCases as m (m.id)}<option value={m.id}>{SPECIES[m.sp]} {KIND[m.kind].toLowerCase()} · {m.date}{m.name ? ` · ${m.name}` : ''}</option>{/each}
        </select>
      </label>
    {/if}
    <p class="help">Va cifrado: los teléfonos que lo pasan no pueden leerlo. Puede tardar, porque viaja de teléfono en teléfono cuando comparten.</p>
    <div class="row">
      <button class="btn primary" onclick={() => send(to)} disabled={busy}>{busy ? 'Guardando…' : to ? 'Responder' : 'Enviar aviso'}</button>
      <button class="btn ghost" onclick={() => (open = null)}>Cancelar</button>
    </div>
  </div>
{/snippet}

{#if c.au === MM_AUTHOR}
  {#if c.url && c.st === 'A'}
    <section class="knocks">
      <h2>Avisar al dueño</h2>
      <p class="help">Este caso viene de misionmascota.org: contactá a quien lo publicó desde la ficha del sitio.</p>
      <a class="btn" href={siteLink(c.url)} target="_blank" rel="noopener">Avisar en misionmascota.org</a>
    </section>
  {/if}
{:else if c.mine}
  {#if threads.length}
    <section class="knocks">
      <h2>Avisos</h2>
      <p class="help">Personas que creen saber algo de este caso. Lo que te escriben solo lo podés leer vos. Si querés que te contacten, respondé eligiendo qué contacto mostrarle.</p>
      {#each threads as th (th.who)}
        <div class="thread">
          {#each th.list as x (x.k)}{@render message(x)}{/each}
          {#if open === th.who && th.box}
            {@render compose({ pk: th.who, box: th.box })}
          {:else}
            <div class="row">
              {#if th.box && th.list.filter((x) => x.au === app.pk).length < MAX_KNOCKS_PER_TARGET}
                <button class="btn small primary" onclick={() => start(th.who)}>Responder</button>
              {/if}
              <a class="btn small ghost" href="#/persona/{encodeURIComponent(th.who)}">Ficha</a>
              <button class="btn small ghost" onclick={() => block(th.who)}>Bloquear</button>
            </div>
          {/if}
        </div>
      {/each}
    </section>
  {/if}
{:else if c.st === 'A'}
  <section class="knocks">
    <h2>Avisar al dueño</h2>
    {#if !c.bx}
      <p class="help">{c.contact ? 'Usá el contacto del caso.' : ''} El dueño usa una versión de la app que todavía no recibe avisos.</p>
    {:else}
      {#each mineThread as x (x.k)}{@render message(x)}{/each}
      {#if open === ''}
        {@render compose()}
      {:else if sentCount < MAX_KNOCKS_PER_TARGET}
        <p class="help">¿Lo tenés, lo viste o sabés algo? Mandale un aviso al dueño sin que tenga que publicar su teléfono.</p>
        <button class="btn primary" onclick={() => start('')}>{sentCount ? 'Mandar otro aviso' : 'Avisar al dueño'}</button>
      {:else}
        <p class="help">Ya mandaste {MAX_KNOCKS_PER_TARGET} avisos por este caso. Esperá la respuesta.</p>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .knocks {
    display: grid;
    gap: 0.6rem;
    margin-bottom: 1.4rem;
  }
  .knocks h2,
  .help {
    margin: 0;
  }
  .thread {
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--card);
  }
  .msg {
    padding: 0.5rem 0.7rem;
    border-radius: 10px;
    border: 1px solid var(--line);
  }
  .msg.me {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .msg p {
    margin: 0.15rem 0;
  }
  .meta {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .note {
    white-space: pre-line;
  }
  ul {
    margin: 0.2rem 0;
    padding-left: 1.1rem;
  }
  li small {
    color: var(--muted);
  }
  .compose {
    display: grid;
    gap: 0.5rem;
  }
  .check {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
  }
  .check input {
    margin-top: 0.25rem;
    width: 1.2rem;
    height: 1.2rem;
  }
  .check small {
    color: var(--muted);
  }
  textarea {
    width: 100%;
  }
</style>
