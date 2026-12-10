<script lang="ts">
  import { onMount } from 'svelte';
  import CaseCard from '../components/CaseCard.svelte';
  import { app, setContact, setTrust, toast, trustOf, type TrustChoice } from '../lib/app.svelte';
  import { back } from '../lib/router.svelte';
  import { LEVEL_HELP, LEVEL_LABEL, NAME_MAX, NOTE_MAX, levelOf, nameOf, verifyCode } from '../lib/contacts';
  import { loadCarriers, undoCarrier, type Carried } from '../lib/provenance';
  import { MM_AUTHOR } from '../lib/wire';
  import { loadTombs, tombsAbout } from '../lib/moderation';
  import { knownBy, loadMine } from '../lib/receipts';
  import { reunionsOf, rightVotes } from '../lib/reunions';
  import { movedAndReunited, myTally } from '../lib/carries';
  import { loadWall, wentUp } from '../lib/spread';
  import { attOf, type Att } from '../lib/attest';
  import { allVotes } from '../lib/votes';
  import PersonChip from '../components/PersonChip.svelte';

  /**
   * One key, named or not (docs/trust.md): my name, trust and note for it, how sure I am who it is, and plain facts
   * from this phone. Replaces the old reputation ranking: facts, never a score.
   */
  let { pk }: { pk: string } = $props();

  const me = $derived(pk === app.pk);
  const contact = $derived(app.contacts[pk]);
  const level = $derived(levelOf(contact));
  const trust = $derived(trustOf(pk));
  const code = $derived(verifyCode(pk));
  const theirs = $derived(app.cases.filter((c) => c.au === pk));
  const open = $derived(theirs.filter((c) => c.st === 'A'));
  const firstSeen = $derived(theirs.filter((c) => !c.mine && c.rx).reduce((m, c) => Math.min(m, c.rx), Infinity));
  const broughtHere = $derived(app.cases.filter((c) => c.via?.p === pk && c.au !== pk).length);

  let name = $state('');
  let note = $state('');
  let carried = $state<Carried | null>(null);
  let removed = $state(0);
  let vouchers = $state<string[]>([]); // signers of its receipts that I met or trust
  let siteVouched = $state<string[]>([]); // other signers, with a site attestation
  let att = $state<Att | null>(null); // what misionmascota.org vouches for about this key
  let myReceipts = $state(0);
  let right = $state(0); // its "Puede ser" votes on pairs later confirmed by both sides
  const reunited = $derived(reunionsOf(pk, app.reunions).length);
  const tally = $derived(me ? myTally(app.pk, app.carries) : { cases: 0, phones: 0 });
  const wentHome = $derived(me ? movedAndReunited(app.pk, app.carries, app.cases).length : 0);
  let upWall = $state(0); // posts I passed on that the network moved up the wall (spread.ts)
  $effect(() => {
    if (me) void loadWall().then((w) => (upWall = wentUp(w)));
  });
  let confirmBlock = $state(false);
  let confirmUndo = $state(false);
  let busy = $state(false);

  $effect(() => {
    name = contact?.name ?? '';
    note = contact?.note ?? '';
  });
  onMount(async () => {
    carried = (await loadCarriers())[pk] ?? null;
    removed = tombsAbout(pk, await loadTombs()).length;
    right = rightVotes(pk, await allVotes(), $state.snapshot(app.reunions) as typeof app.reunions);
    if (pk === app.pk) myReceipts = Object.keys(await loadMine()).length;
    else {
      const k = await knownBy(pk, $state.snapshot(app.contacts), app.pk, Date.now(), async (s) => !!(await attOf(s, app.pk)));
      vouchers = k.known;
      siteVouched = k.attested;
    }
    att = await attOf(pk, app.pk);
  });

  const day = (t: number) => new Date(t).toLocaleDateString('es-AR', { dateStyle: 'medium' });
  const casos = (n: number) => `${n} caso${n === 1 ? '' : 's'}`;

  async function saveName() {
    if (name.trim() === (contact?.name ?? '')) return;
    await setContact(pk, { name });
    toast(name.trim() ? 'Nombre guardado. Solo lo ves vos.' : 'Nombre borrado');
  }
  async function saveNote() {
    if (note === (contact?.note ?? '')) return;
    await setContact(pk, { note });
  }
  async function choose(to: TrustChoice) {
    if (to === trust) return;
    if (to === 'block' && !confirmBlock) return void (confirmBlock = true);
    busy = true;
    try {
      const gone = await setTrust(pk, to);
      toast(to === 'block' ? `Bloqueada: se borraron ${casos(gone)} y no vas a recibir más de esta persona.` : to === 'yes' ? 'Marcada como de confianza.' : 'Sin opinión.');
    } finally {
      busy = false;
      confirmBlock = false;
    }
  }
  async function verify(on: boolean) {
    await setContact(pk, { verified: on ? Date.now() : undefined });
    toast(on ? 'Verificado: el código coincide.' : 'Verificación quitada.');
  }
  async function undoBrought() {
    if (!confirmUndo) return void (confirmUndo = true);
    busy = true;
    try {
      toast(`Deshecho: se borraron ${casos(await undoCarrier(pk))} que te pasó. No vuelven aunque otro teléfono los mande.`);
    } finally {
      busy = false;
      confirmUndo = false;
    }
  }
</script>

<header class="bar">
  <button class="icon" onclick={back} aria-label="Volver">‹</button>
  <h1>{me ? 'Vos' : nameOf(pk, app.contacts)}{#if trust === 'yes'} <span class="ok" title="De confianza">✓</span>{/if}</h1>
</header>

{#if pk === MM_AUTHOR}
  <p class="help">Publicaciones importadas de misionmascota.org.</p>
{:else}
  {#if me}
    <section class="box">
      <h2>Tu código de verificación</h2>
      <p class="code">{code}</p>
      <p class="help">Mostráselo a quien quiera verificarte: lo tiene que ver igual en tu ficha en su teléfono.</p>
    </section>
    <section class="box">
      <h2>Constancias de encuentro</h2>
      <p class="help">
        {myReceipts ? `${myReceipts} persona${myReceipts === 1 ? '' : 's'} firmaron que compartieron casos con vos en persona.` : 'Todavía nadie firmó que compartió casos con vos en persona.'}
        Viajan con tus casos por conexión directa y en archivos, y cuentan para quien conoce a esas personas.
      </p>
    </section>
    <section class="box">
      <h2>Casos que ayudaste a mover</h2>
      <p class="help">
        {tally.cases
          ? `Llevaste ${tally.cases} caso${tally.cases === 1 ? '' : 's'} de misionmascota.org a ${tally.phones} teléfono${tally.phones === 1 ? '' : 's'} nuevo${tally.phones === 1 ? '' : 's'}.${upWall ? ` ${upWall === 1 ? 'Uno subió' : `${upWall} subieron`} en el muro de misionmascota.org.` : ''}${wentHome ? ` ${wentHome === 1 ? 'Uno volvió' : `${wentHome} volvieron`} a casa.` : ''}`
          : 'Todavía no pasaste casos publicados en misionmascota.org a teléfonos que no los tuvieran.'}
        Cada teléfono nuevo que recibe un caso en persona ayuda a que se vea más.
      </p>
    </section>
  {:else}
    <section class="box">
      <label>
        Nombre para reconocerla
        <input bind:value={name} maxlength={NAME_MAX} placeholder="Ej.: Ana del refugio" onblur={saveName} onkeydown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()} />
      </label>
      <p class="help">Solo lo ves vos: no viaja con nada. Ponerle nombre no quiere decir que confíes.</p>

      <div class="seg" role="radiogroup" aria-label="Confianza">
        {#each [['yes', 'Confío'], ['none', 'Sin opinión'], ['block', 'Bloqueada']] as [v, label] (v)}
          <button role="radio" aria-checked={trust === v} class:on={trust === v} class:danger={v === 'block' && confirmBlock} disabled={busy} onclick={() => choose(v as TrustChoice)}>
            {v === 'block' && confirmBlock ? '¿Bloquear y borrar todo?' : label}
          </button>
        {/each}
      </div>
      {#if confirmBlock}<button class="btn small ghost" onclick={() => (confirmBlock = false)}>No bloquear</button>{/if}
      {#if trust === 'block'}<p class="help">No ves ni pasás sus casos, votos ni avisos.</p>{/if}
    </section>

    <section class="box">
      <h2>¿Quién es?</h2>
      {#if level}
        <p><span class="lvl l-{level}">{LEVEL_LABEL[level]}</span></p>
        <p class="help">{LEVEL_HELP[level]}</p>
      {:else}
        <p class="help">Una clave que todavía no conocés.</p>
      {/if}
      {#if contact?.met}<p class="help">Última vez que compartieron en persona: {day(contact.met)}.</p>{/if}
      <p class="small">Código de verificación</p>
      <p class="code">{code}</p>
      <p class="help">Para verificar: que abra Ajustes → Contactos en su teléfono y te lea su código. Si es exactamente este, es esta persona.</p>
      {#if contact?.verified}
        <p class="help">Verificado el {day(contact.verified)}. <button class="link" onclick={() => verify(false)}>Quitar</button></p>
      {:else}
        <button class="btn small" onclick={() => verify(true)}>Coincide con su código</button>
      {/if}
    </section>

    <section class="box">
      <h2>Lo que sabe este teléfono</h2>
      <ul class="facts">
        {#if theirs.length}<li>Publicó {casos(theirs.length)} que tenés acá{open.length !== theirs.length ? `, ${open.length} activo${open.length === 1 ? '' : 's'}` : ''}.</li>{/if}
        {#if firstSeen < Infinity}<li>Te llegó algo suyo por primera vez el {day(firstSeen)}.</li>{/if}
        {#if carried}<li>Te pasó {casos(carried.n)} de otras personas{carried.x ? `; deshiciste o bloqueaste ${carried.x}` : ''}.</li>{/if}
        {#if vouchers.length}
          <li>
            La conoce{vouchers.length === 1 ? '' : 'n'} en persona {vouchers.length} persona{vouchers.length === 1 ? '' : 's'} que vos conocés:
            <span class="vouch">{#each vouchers as v (v)}<PersonChip pk={v} link />{/each}</span>
          </li>
        {/if}
        {#if siteVouched.length}
          <li>
            {vouchers.length ? 'Y la conoce' : 'La conoce'}{siteVouched.length === 1 ? '' : 'n'} en persona {siteVouched.length} persona{siteVouched.length === 1 ? '' : 's'} con casos verificados en misionmascota.org:
            <span class="vouch">{#each siteVouched as v (v)}<PersonChip pk={v} link />{/each}</span>
          </li>
        {/if}
        {#if att}
          <li>
            misionmascota.org: {casos(att.verified)} verificado{att.verified === 1 ? '' : 's'} por mail{att.reunited ? ` · ${att.reunited} reencuentro${att.reunited === 1 ? '' : 's'}` : ''}
            <small>(constancia firmada por el sitio, del {day(att.t)})</small>.
          </li>
        {/if}
        {#if reunited}<li>{reunited} reencuentro{reunited === 1 ? '' : 's'} confirmado{reunited === 1 ? '' : 's'} por la otra parte.</li>{/if}
        {#if right}<li>Acertó en {right} comparaci{right === 1 ? 'ón' : 'ones'}: votó «Puede ser» antes de que las dos partes confirmaran el reencuentro.</li>{/if}
        {#if removed}<li class="bad">misionmascota.org quitó contenido suyo por moderación ({removed}).</li>{/if}
        {#if !theirs.length && !carried && !removed && !vouchers.length && !siteVouched.length && !att && !reunited && !right}<li>Nada todavía.</li>{/if}
      </ul>
      {#if broughtHere}
        <button class="btn small" class:danger={confirmUndo} disabled={busy} onclick={undoBrought}>
          {confirmUndo ? `¿Borrar los ${casos(broughtHere)}?` : `Deshacer lo que te pasó (${casos(broughtHere)})`}
        </button>
        {#if confirmUndo}<button class="btn small ghost" onclick={() => (confirmUndo = false)}>No</button>{/if}
      {/if}
    </section>

    <section class="box">
      <label>
        Nota privada
        <textarea bind:value={note} maxlength={NOTE_MAX} rows="3" placeholder="Solo para vos" onblur={saveNote}></textarea>
      </label>
    </section>
  {/if}

  {#if theirs.length}
    <h2 class="sub">Sus casos en este teléfono</h2>
    <div class="cards">
      {#each theirs as c (c.id)}<CaseCard {c} />{/each}
    </div>
  {/if}

  {#if !me}
    <p class="help warn">Misión Mascota nunca pide dinero por un reencuentro. Desconfiá de quien te lo pida en su nombre.</p>
  {/if}
{/if}

<style>
  .ok {
    color: var(--brand);
  }
  .code {
    font: 700 1.35rem/1.3 ui-monospace, monospace;
    letter-spacing: 0.05em;
    margin: 0.2rem 0 0.4rem;
  }
  .small {
    margin: 0.8rem 0 0;
    font-size: 0.85rem;
    color: var(--muted);
  }
  label {
    display: grid;
    gap: 0.3rem;
  }
  .seg {
    display: flex;
    gap: 0.3rem;
    margin: 0.6rem 0 0.4rem;
    flex-wrap: wrap;
  }
  .seg button {
    flex: 1;
    padding: 0.5rem;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--card);
    color: inherit;
    font: inherit;
  }
  .seg button.on {
    background: var(--brand);
    border-color: var(--brand);
    color: #fff;
  }
  .danger {
    background: var(--accent) !important;
    border-color: var(--accent) !important;
    color: #fff !important;
  }
  .lvl {
    display: inline-block;
    padding: 0.1rem 0.6rem;
    border-radius: 99px;
    font-weight: 700;
    font-size: 0.85rem;
    background: var(--soft);
  }
  .l-verified {
    background: var(--brand);
    color: #fff;
  }
  .facts {
    margin: 0 0 0.6rem;
    padding-left: 1.1rem;
  }
  .vouch {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.8rem;
    margin-top: 0.3rem;
  }
  .facts .bad {
    color: var(--accent);
    font-weight: 600;
  }
  .facts li {
    margin: 0.25rem 0;
  }
  .sub {
    font-size: 1rem;
    margin: 1.2rem 0 0.6rem;
  }
  .cards {
    display: grid;
    gap: 0.6rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--brand);
    text-decoration: underline;
    font: inherit;
  }
  .warn {
    margin-top: 1.2rem;
  }
</style>
