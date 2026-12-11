<script lang="ts">
  import Nav from './components/Nav.svelte';
  import Home from './pages/Home.svelte';
  import CaseForm from './pages/CaseForm.svelte';
  import CaseView from './pages/CaseView.svelte';
  import Sync from './pages/Sync.svelte';
  import Settings from './pages/Settings.svelte';
  import MapPage from './pages/MapPage.svelte';
  import Person from './pages/Person.svelte';
  import Contacts from './pages/Contacts.svelte';
  import Tracked from './pages/Tracked.svelte';
  import ShareLink from './pages/ShareLink.svelte';
  import Review from './pages/Review.svelte';
  import Intro from './components/Intro.svelte';
  import { app, dismissToast, setImportPreset, statsSeen, updateSettings } from './lib/app.svelte';
  import type { ImportPreset } from './lib/settings';
  import { back, go, route } from './lib/router.svelte';
  import type { Goal } from './lib/roles';

  // Shown once on first run, until its risks are accepted; #/intro replays it from Ajustes.
  const replay = $derived(route.name === 'intro');
  async function introDone(preset: ImportPreset, goal: Goal) {
    if (!app.settings.introSeen) await updateSettings({ introSeen: Date.now() });
    if (!app.statsTold) await statsSeen(); // the intro says it
    if (goal === 'help') await updateSettings({ volunteer: true });
    if (goal && goal !== 'help') go(`nuevo?tipo=${goal}`); // straight to the case form, kind picked
    else if (replay) back();
    if (preset !== app.settings.autoImport) void setImportPreset(preset); // may ask for the location
  }

  // index.html shows the splash until start-up ends, well or badly (app.fail shows its own screen).
  $effect(() => {
    if (!app.ready && !app.fail) return;
    const splash = document.getElementById('splash');
    if (!splash) return;
    splash.classList.add('gone');
    setTimeout(() => splash.remove(), 300);
  });
</script>

{#if !app.ready && app.fail}
  <div class="stuck" role="alert">
    {#if app.fail === 'blocked'}
      <h1>Cerrá las otras ventanas de la app</h1>
      <p>Hay otra pestaña o ventana de Misión Mascota abierta con la versión anterior, y no deja actualizar los datos.</p>
      <p>Cerrala (o cerrá Chrome por completo) y esta pantalla sigue sola. Tus casos no se pierden.</p>
    {:else if app.fail === 'slow'}
      <h1>Está tardando más de lo normal</h1>
      <p>Cerrá las otras pestañas o ventanas de la app y probá de nuevo. Si sigue igual, forzá el cierre de Chrome desde los ajustes del teléfono.</p>
    {:else}
      <h1>No se pudo abrir la app</h1>
      <p>Probá de nuevo. Si sigue pasando, forzá el cierre de Chrome desde los ajustes del teléfono.</p>
      {#if app.failDetail}<p class="detail">{app.failDetail}</p>{/if}
    {/if}
    <button class="btn primary" onclick={() => location.reload()}>Reintentar</button>
  </div>
{:else if !app.ready}
  <p class="loading">Cargando…</p><!-- under the splash; seen only if index.html had none -->
{:else if !app.settings.introSeen || replay}
  <Intro accepted={!!app.settings.introSeen} preset={app.settings.autoImport} ondone={introDone} />
{:else}
  <main>
    {#if app.update}
      <button class="update" onclick={app.update}>Hay una versión nueva · Tocá para actualizar</button>
    {/if}
    {#if route.name === 'nuevo'}
      {#key route.query.get('tipo')}<CaseForm />{/key}
    {:else if route.name === 'editar'}
      {#key route.arg}<CaseForm id={route.arg} />{/key}
    {:else if route.name === 'caso'}
      {#key route.arg}<CaseView id={route.arg} />{/key}
    {:else if route.name === 'sync'}
      <Sync />
    {:else if route.name === 'mapa'}
      <MapPage />
    {:else if route.name === 'seguidos'}
      <Tracked />
    {:else if route.name === 'persona'}
      {#key route.arg}<Person pk={route.arg} />{/key}
    {:else if route.name === 'contactos' || route.name === 'ranking'}
      <Contacts />
    {:else if route.name === 'link'}
      {#key route.query.get('u')}<ShareLink />{/key}
    {:else if route.name === 'ajustes'}
      <Settings />
    {:else if route.name === 'revision'}
      <Review />
    {:else}
      <Home />
    {/if}
  </main>
  <Nav />
{/if}

{#if app.toast}
  <div class="toast" role="status">
    <span>{app.toast}</span>
    {#if app.toastAction}
      {@const a = app.toastAction}
      <button onclick={() => (a.run(), dismissToast())}>{a.label}</button>
    {/if}
  </div>
{/if}

<style>
  main {
    max-width: 640px;
    margin: 0 auto;
    padding: 0 1rem calc(5rem + env(safe-area-inset-bottom));
  }
  .stuck {
    max-width: 30rem;
    margin: 20vh auto 0;
    padding: 1rem;
    display: grid;
    gap: 0.6rem;
  }
  .stuck h1 {
    font-size: 1.25rem;
    margin: 0;
  }
  .stuck p {
    margin: 0;
  }
  .detail {
    font-family: monospace;
    font-size: 0.8rem;
    color: var(--muted);
    word-break: break-word;
  }
  .loading {
    text-align: center;
    margin-top: 40vh;
    color: var(--muted);
  }
  .update {
    width: 100%;
    margin-top: 0.75rem;
    padding: 0.7rem;
    border: 0;
    border-radius: 12px;
    background: var(--accent);
    color: var(--accent-ink);
    font: inherit;
    font-weight: 600;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(4.6rem + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    width: max-content;
    max-width: calc(100vw - 2rem);
    padding: 0.7rem 1rem;
    border-radius: 12px;
    background: var(--text);
    color: var(--bg);
    font-size: 0.9rem;
    z-index: 20;
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.2);
    display: flex;
    align-items: center;
    gap: 1rem;
  }
  .toast button {
    margin: -0.4rem -0.4rem -0.4rem 0;
    padding: 0.4rem 0.6rem;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: #c2410c; /* dark orange on the light toast (dark theme) */
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  :global([data-theme='light']) .toast button {
    color: #fdba74; /* light orange reads on the dark toast */
  }
</style>
