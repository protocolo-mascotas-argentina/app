<script lang="ts">
  import { app, toast } from '../lib/app.svelte';
  import { kvGet } from '../lib/db';
  import {
    dismissSiteClosed, getPublication, publishGaps, refreshPublication, resendCode, siteConfig, submitCase, verifyCode,
    type Privacy, type Publication, type SiteConfig,
  } from '../lib/publish';
  import type { PetCase } from '../lib/types';
  import { agoText, longDate } from '../lib/vocab';
  import { today } from '../lib/geo';

  let { c, open = false, onclose }: { c: PetCase; open?: boolean; onclose: (st: 'R' | 'I') => void } = $props();

  let config = $state<SiteConfig | null>(null);
  let pub = $state<Publication | null>(null);
  let loaded = $state(false);
  let showForm = $state(false);
  let email = $state('');
  let phone = $state('');
  let privacy = $state<Privacy>(3);
  let dateOk = $state(false); // the site gets this date as lost_at / found_at: asked every time, it is easy to leave wrong
  let code = $state('');
  let busy = $state(false);
  let error = $state('');
  let el = $state<HTMLElement | null>(null);

  // Opened on purpose (after saving, from a reminder): the section is far down the case page, bring it up.
  $effect(() => {
    if (open && el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const problems = $derived(publishGaps(c));
  const fix = (field: string) => `#/editar/${encodeURIComponent(c.id)}?falta=${field}`;

  // Read what this phone knows, then ask the site for news (a code typed elsewhere, a post closed on the web).
  $effect(() => {
    const id = c.id;
    let live = true;
    void (async () => {
      const [p, saved, cfg] = await Promise.all([getPublication(id), kvGet<string>('publishEmail', ''), app.online ? siteConfig() : null]);
      if (!live) return;
      pub = p;
      email ||= saved;
      config = cfg;
      loaded = true;
      showForm = !p && open;
      if (p && app.online && p.status !== 'closed') {
        try {
          const fresh = await refreshPublication(id);
          if (live) pub = fresh;
        } catch {
          if (live) pub = await getPublication(id);
        }
      }
    })();
    return () => (live = false);
  });

  // While the site processes the confirmed case, look again every few seconds (it takes a queued job).
  $effect(() => {
    if (pub?.status !== 'publishing' || !app.online) return;
    const id = c.id;
    const timer = setInterval(async () => {
      try {
        pub = await refreshPublication(id);
      } catch {
        /* next tick */
      }
    }, 5000);
    return () => clearInterval(timer);
  });

  async function run(fn: () => Promise<Publication>, ok?: string) {
    busy = true;
    error = '';
    try {
      pub = await fn();
      if (ok) toast(ok);
    } catch (e) {
      error = (e as Error).message;
      pub = await getPublication(c.id);
    } finally {
      busy = false;
    }
  }

  function send(e: Event) {
    e.preventDefault();
    void run(() => submitCase($state.snapshot(c) as PetCase, { email, phone, privacy }), 'Te mandamos un código por e-mail').then(() => {
      if (pub) showForm = false;
    });
  }

  function confirm(e: Event) {
    e.preventDefault();
    void run(() => verifyCode(c.id, code), '¡Listo! Tu caso se está publicando en misionmascota.org');
  }

  async function notNow() {
    await dismissSiteClosed(c.id);
    pub = await getPublication(c.id);
  }

  const closedOnSite = $derived(
    !!pub && !pub.dismissed && c.st === 'A' && (pub.post_status === 'reunited' || pub.post_status === 'closed'),
  );
</script>

{#if loaded && (pub || config?.accepting)}
  <section class="pub" bind:this={el}>
    <h2>misionmascota.org</h2>

    {#if closedOnSite && pub}
      <div class="banner">
        <p>
          {pub.post_status === 'reunited' ? 'En misionmascota.org este caso figura como reencuentro.' : 'Este caso se cerró en misionmascota.org.'}
          ¿Lo cerrás acá también?
        </p>
        <div class="row">
          <button class="btn primary small" onclick={() => onclose(pub?.post_status === 'reunited' ? 'R' : 'I')}>Cerrar acá también</button>
          <button class="btn ghost small" onclick={notNow}>No</button>
        </div>
      </div>
    {/if}

    {#if !pub}
      {#if problems.length}
        <div class="missing" role="status">
          <p><strong>Todavía no está publicado en misionmascota.org.</strong> Para que el sitio lo acepte, falta:</p>
          <ul class="todo">{#each problems as p}<li><a href={fix(p.field)}>{p.text}</a></li>{/each}</ul>
          <p class="help">Mientras tanto viaja igual entre teléfonos.</p>
          <a class="btn primary" href={fix(problems[0].field)}>Completar el caso</a>
        </div>
      {:else if !showForm}
        <p class="help"><strong>Listo para publicar.</strong> Publicalo también en el sitio: lo ven quienes buscan en la web y entra al buscador de coincidencias.</p>
        <button class="btn primary" onclick={() => (showForm = true)} disabled={!app.online}>Publicar en misionmascota.org</button>
        {#if !app.online}<p class="help">Necesitás conexión.</p>{/if}
      {:else}
        <form onsubmit={send}>
          <label class="check date-ok">
            <input type="checkbox" bind:checked={dateOk} required />
            <span>Sí, {c.kind === 'L' ? 'se perdió' : 'lo encontré'} el <b>{longDate(c.date)}</b> ({agoText(c.date, today())}).
              <small>Si no, <a href="#/editar/{encodeURIComponent(c.id)}">corregí la fecha</a>: con ella se buscan coincidencias.</small></span>
          </label>
          <label>Tu e-mail
            <input type="email" bind:value={email} required maxlength="255" autocomplete="email" inputmode="email" placeholder="nombre@ejemplo.com" />
          </label>
          <p class="help">Te mandamos un código para confirmarlo. Hasta que lo escribas acá, el caso no se publica. El e-mail no se muestra en el sitio.</p>
          <label>Teléfono (opcional)
            <input type="tel" bind:value={phone} maxlength="32" autocomplete="tel" inputmode="tel" placeholder="11 2345 6789" />
          </label>
          <label>¿Quién ve tu contacto en el sitio?
            <select bind:value={privacy}>
              <option value={3}>Nadie: te escriben por mensajes del sitio (recomendado)</option>
              <option value={2}>Solo personas que publicaron un caso</option>
              <option value={1}>Cualquiera que vea el aviso</option>
            </select>
          </label>
          <p class="help">
            Al publicar aceptás los <a href={config?.terms_url} target="_blank" rel="noopener">términos</a> y la
            <a href={config?.privacy_url} target="_blank" rel="noopener">política de privacidad</a> de Misión Mascota. Se crea una
            cuenta con tu e-mail, o se usa la que ya tengas.
          </p>
          {#if error}<p class="error">{error}</p>{/if}
          <div class="row">
            <button class="btn primary" disabled={busy || !app.online || !dateOk}>{busy ? 'Enviando…' : 'Mandarme el código'}</button>
            <button type="button" class="btn ghost" onclick={() => (showForm = false)}>Cancelar</button>
          </div>
        </form>
      {/if}
    {:else if pub.status === 'pending'}
      <form onsubmit={confirm}>
        <p>Te mandamos un código a <strong>{pub.email}</strong>. Escribilo acá para publicar el caso.</p>
        <label>Código
          <input bind:value={code} required inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" class="code" />
        </label>
        {#if error}<p class="error">{error}</p>{/if}
        <div class="row">
          <button class="btn primary" disabled={busy || !app.online}>{busy ? 'Confirmando…' : 'Confirmar'}</button>
          {#if pub.resends_left > 0}
            <button type="button" class="btn ghost" disabled={busy || !app.online} onclick={() => run(() => resendCode(c.id), 'Te mandamos otro código')}>
              Reenviar código ({pub.resends_left})
            </button>
          {/if}
        </div>
        <p class="help">¿No llega? Revisá el correo no deseado. También podés publicarlo desde el botón del e-mail. Si no lo confirmás en 7 días, se borra.</p>
      </form>
    {:else if pub.status === 'publishing'}
      <p class="help">E-mail confirmado. El caso se está publicando: en un momento aparece el enlace.</p>
    {:else if pub.status === 'failed'}
      <p class="error">{pub.failure ?? 'No se pudo publicar.'}</p>
    {:else}
      <p class="help">
        {pub.post_status === 'active' ? 'Publicado en misionmascota.org.' : pub.post_status === 'expired' ? 'El aviso en misionmascota.org venció: lo podés renovar desde el sitio.' : 'El aviso en misionmascota.org está cerrado.'}
        {#if pub.closeWanted}Falta avisarle al sitio que cerraste el caso: se manda cuando haya conexión.{/if}
      </p>
      {#if pub.url && !c.url}<a class="btn" href={pub.url} target="_blank" rel="noopener">Ver en misionmascota.org</a>{/if}
    {/if}
  </section>
{/if}

<style>
  .pub {
    display: grid;
    gap: 0.6rem;
    padding: 0.9rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
  }
  .pub h2 {
    margin: 0;
    font-size: 1.05rem;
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
    flex: none;
  }
  .check small {
    display: block;
    color: var(--muted);
  }
  form {
    display: grid;
    gap: 0.6rem;
  }
  p {
    margin: 0;
  }
  .todo {
    margin: 0;
    padding-left: 1.1rem;
  }
  .code {
    font-size: 1.4rem;
    letter-spacing: 0.3em;
    text-align: center;
  }
  .missing {
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem;
    border-radius: 10px;
    border-left: 4px solid var(--warn);
    background: color-mix(in srgb, var(--warn) 12%, transparent);
  }
  .missing .btn {
    justify-self: start;
  }
  .todo a {
    color: inherit;
  }
  .banner {
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem;
    border-radius: 10px;
    background: color-mix(in srgb, var(--found) 14%, transparent);
  }
</style>
