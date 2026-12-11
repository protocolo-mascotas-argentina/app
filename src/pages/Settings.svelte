<script lang="ts">
  import { siteLink } from '../lib/sitelink';
  import { onMount, tick } from 'svelte';
  import { route } from '../lib/router.svelte';
  import ChannelList from '../components/ChannelList.svelte';
  import MapBox from '../components/MapBox.svelte';
  import Toggle from '../components/Toggle.svelte';
  import { app, caseById, checkedCount, setChannels, setImportPreset, toast, uncheckAll, updateSettings } from '../lib/app.svelte';
  import { here } from '../lib/geo';
  import { importMM, type ImportProgress } from '../lib/mm';
  import { interestOf, type ImportPreset } from '../lib/settings';
  import type { Theme } from '../lib/theme';
  import { exportBackup, importBackup } from '../lib/backup';
  import { loadTrack } from '../lib/track';
  import { KIND, PROVINCES, SPECIES } from '../lib/vocab';
  import { db, changed, onChange } from '../lib/db';
  import { versionLabel } from '../lib/version';
  import { DONATE_URL, SOURCE_URL } from '../lib/config';
  import { siteConfig } from '../lib/publish';
  import { preview } from '../lib/stats';
  import { blockedInfo, blockedKeys, unblockSender, type BlockedInfo } from '../lib/knocks';
  import { loadSessions, pruneSessions, summarize, type Session } from '../lib/provenance';
  import SyncSummary from '../components/SyncSummary.svelte';
  import PersonChip from '../components/PersonChip.svelte';
  import { nameOf, verifyCode } from '../lib/contacts';
  import { checkStaff, linkStaff, loadStaff, NAME_MAX, StaffError, unlinkStaff, type StaffLink } from '../lib/staff';

  let area = $state({ ...app.settings.area });
  let importing = $state<ImportProgress | null>(null);
  let abort: AbortController | null = null;
  let usage = $state('');

  // Whether the site carries knocks now; asked only once the relay is on.
  let relayStatus = $state<'' | 'on' | 'off'>('');
  $effect(() => {
    if (app.settings.relay && app.online) void siteConfig().then((c) => (relayStatus = c ? (c.relay ? 'on' : 'off') : ''));
  });

  // Whether the site takes sightings now; asked only while sending them is on.
  let sightStatus = $state<'' | 'on' | 'off'>('');
  $effect(() => {
    if (app.settings.sightings && app.online) void siteConfig().then((c) => (sightStatus = c ? (c.sightings ? 'on' : 'off') : ''));
  });

  // Account link (lib/staff.ts): shown while the site takes links, or once this phone is linked.
  const STAFF_PAGE = 'https://misionmascota.org/mi-cuenta/app-del-telefono';
  let reviewHours = $state(0);
  let staff = $state<StaffLink | null>(null);
  let staffOpen = $state(false);
  let staffCode = $state('');
  let staffName = $state('');
  let staffBusy = $state(false);
  let staffError = $state('');
  let staffUnlinkAsk = $state(false);

  // "Ver qué se envía": the days waiting to go out and the last one misionmascota.org took (stats.ts).
  let statsShown = $state('');
  async function showStats() {
    if (statsShown) return void (statsShown = '');
    const p = await preview();
    statsShown = JSON.stringify({ hoy: p.today && { ...p.today, peers: p.today.peers.length }, enCola: p.queued, ultimoEnviado: p.last }, null, 2);
  }

  onMount(async () => {
    if (route.query.get('seccion') === 'estadisticas') void tick().then(() => document.getElementById('estadisticas')?.scrollIntoView({ behavior: 'smooth' }));
    staff = await loadStaff();
    if (!app.online) return;
    void siteConfig().then((c) => {
      staffOpen = !!(c?.account ?? c?.staff);
      reviewHours = c?.review ? c.review_hours ?? 0 : 0;
      if (route.query.get('seccion') === 'cuenta') void tick().then(() => document.getElementById('cuenta')?.scrollIntoView({ behavior: 'smooth' }));
    });
    if (!staff) return;
    try {
      staff = await checkStaff();
    } catch (e) {
      if (e instanceof StaffError && e.gone) {
        staff = null;
        toast(e.message);
      }
    }
  });

  async function staffLink() {
    staffBusy = true;
    staffError = '';
    try {
      staff = await linkStaff(staffCode, staffName);
      staffCode = '';
      toast(`Vinculado a la cuenta de ${staff.user}`);
    } catch (e) {
      staffError = e instanceof Error ? e.message : String(e);
    } finally {
      staffBusy = false;
    }
  }

  async function staffUnlink() {
    staffBusy = true;
    const { remote } = await unlinkStaff();
    staff = null;
    staffUnlinkAsk = false;
    staffBusy = false;
    toast(remote ? 'Teléfono desvinculado' : 'Desvinculado en este teléfono. Sacalo también de tu cuenta en misionmascota.org cuando tengas conexión.', remote ? 3500 : 7000);
  }

  let blocked = $state<{ pk: string; info?: BlockedInfo }[]>([]);

  // Recent exchanges that brought cases, to undo later (provenance.ts). Only those with cases still here.
  let sessions = $state<Session[]>([]);
  const liveSessions = $derived(sessions.filter((x) => summarize(x, app.cases, app.pk).length));
  const when = (t: number) => new Date(t).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });

  /** Newest first; keys blocked before the info was kept go last. */
  async function loadBlocked() {
    const info = await blockedInfo();
    blocked = (await blockedKeys()).map((pk) => ({ pk, info: info[pk] })).sort((a, b) => (b.info?.t ?? 0) - (a.info?.t ?? 0));
  }

  async function unblock(pk: string) {
    await unblockSender(pk);
    await loadBlocked();
    toast('Desbloqueado: sus casos, votos y avisos nuevos vuelven a llegar');
  }

  // Blocking from a summary below or from a case changes the list too.
  onMount(() => onChange(() => void loadBlocked()));

  onMount(async () => {
    await loadBlocked();
    sessions = pruneSessions(await loadSessions());
    const est = await navigator.storage?.estimate?.();
    if (est?.usage != null) usage = `${(est.usage / 1048576).toFixed(1)} MB usados`;
  });

  /** Turning HD off also frees the space used by other people's HD photos. */
  async function setHd(on: boolean) {
    await updateSettings({ hdPhotos: on });
    if (on) return;
    const d = await db();
    let n = 0;
    for (const c of await d.getAll('cases')) {
      if (c.hd && !c.mine) {
        await d.put('cases', { ...c, hd: null });
        n++;
      }
    }
    if (n) {
      changed();
      toast(`Liberadas ${n} fotos en alta calidad`);
    }
  }

  async function saveArea() {
    await updateSettings({ area: { ...area } });
    toast('Zona guardada');
  }

  async function useHere() {
    try {
      const p = await here();
      area = { ...area, mode: 'radius', lat: p.lat, lng: p.lng };
      await saveArea();
    } catch (e) {
      toast((e as Error).message);
    }
  }

  /** Auto-import presets also move the area; keep the zone editor in step. */
  async function setPreset(p: ImportPreset) {
    await setImportPreset(p);
    area = { ...app.settings.area };
  }

  async function runImport() {
    abort = new AbortController();
    importing = { page: 0, pages: 1, added: 0, updated: 0 };
    try {
      const r = await importMM({ days: app.settings.importDays, interest: interestOf(app.settings) }, (p) => (importing = p), abort.signal);
      await updateSettings({ lastImport: Date.now() });
      toast(`Importados: ${r.added} nuevos, ${r.updated} actualizados`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 5000);
    } finally {
      importing = null;
      abort = null;
    }
  }

  async function clearChecked() {
    const n = checkedCount();
    const undo = await uncheckAll();
    toast(`Desmarcados ${n} caso${n === 1 ? '' : 's'}`, 6000, { label: 'Deshacer', run: () => void undo() });
  }

  async function backup() {
    const blob = await exportBackup();
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(blob),
      download: `misionmascota-respaldo-${new Date().toISOString().slice(0, 10)}.mmbak`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function restore(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const r = await importBackup(file);
      app.track = await loadTrack(); // notes and statuses merged from the file
      toast(`Restaurados ${r.cases} casos${r.identity ? ' y tu identidad' : ''}`);
    } catch (err) {
      toast((err as Error).message, 5000);
    }
  }

  const lastImport = $derived(app.settings.lastImport ? new Date(app.settings.lastImport).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca');
</script>

<header class="bar"><h1>Ajustes</h1></header>

<section class="box">
  <h2>Cómo usás la app</h2>
  <div class="toggles">
    <Toggle title="Modo voluntario" checked={app.settings.volunteer} onchange={(on) => updateSettings({ volunteer: on })}>
      Para ayudar a familias y personas en tránsito: en Casos ves primero los que necesitan ayuda en tu zona («Mi zona», más abajo), podés seguir hasta 200 casos con estado y notas propias, y las comparaciones de los que seguís llegan en un resumen diario (las muy fuertes, al momento). Si perdiste o encontraste una mascota, la app ya te muestra primero lo que te sirve, sin activar nada.
    </Toggle>
  </div>
</section>

<section class="box">
  <h2>Apariencia</h2>
  <div class="seg">
    {#each [['system', 'Sistema'], ['light', 'Claro'], ['dark', 'Oscuro']] as [v, label]}
      <label class:on={app.settings.theme === v}><input type="radio" name="theme" value={v} checked={app.settings.theme === v} onchange={() => updateSettings({ theme: v as Theme })} />{label}</label>
    {/each}
  </div>
</section>

<section class="box" id="internet">
  <h2>Funciones con internet</h2>
  <p class="help">Los casos viajan de teléfono a teléfono sin ningún servidor. Estas funciones extra sí usan uno para mejorar la experiencia. Ninguna hace falta: apagadas, la app sigue funcionando.</p>
  <div class="toggles">
    <Toggle title="Fondo del mapa" checked={app.settings.mapTiles} onchange={(on) => updateSettings({ mapTiles: on })}>
      Las calles y lugares se bajan de los servidores de OpenStreetMap. Apagado, los mapas muestran solo los casos y tu zona, sin fondo.
    </Toggle>
    <Toggle title="Conexión entre redes distintas" checked={app.settings.stun} onchange={(on) => updateSettings({ stun: on })}>
      Usa un servidor público (STUN) solo para descubrir la dirección. Los casos nunca pasan por él. Apagado, la conexión directa funciona solo en la misma red wifi.
    </Toggle>
    <Toggle title="Avisos por misionmascota.org" checked={app.settings.relay} onchange={(on) => updateSettings({ relay: on })}>
      Tus avisos y respuestas pasan por el sitio, y la app busca ahí los tuyos cuando hay conexión: llegan aunque los teléfonos nunca se crucen. Van cifrados: el sitio no puede leer el mensaje ni el contacto, solo ve a qué caso y de qué teléfono. Apagado, viajan solo de teléfono a teléfono.
    </Toggle>
    {#if app.settings.relay && relayStatus === 'off'}<p class="help">misionmascota.org no está llevando avisos ahora: siguen viajando de teléfono a teléfono.</p>{/if}
    <Toggle title="Avistajes a misionmascota.org" checked={app.settings.sightings} onchange={(on) => updateSettings({ sightings: on })}>
      Cuando cargás un animal que viste, se manda al sitio con sus fotos y el lugar, para que lo vean las familias que buscan. Sin cuenta, no lleva tu nombre ni tus contactos y el equipo lo revisa antes de mostrarlo{reviewHours ? ` (hasta ${reviewHours} h)` : ''}. Con tu cuenta vinculada se publica al instante, a tu nombre. Se manda una vez, si tiene foto y es de las últimas 4 semanas. Apagado, queda solo en los teléfonos.
    </Toggle>
    {#if app.settings.sightings && staffOpen && !staff}<p class="help"><a href="#/ajustes" onclick={(e) => { e.preventDefault(); document.getElementById('cuenta')?.scrollIntoView({ behavior: 'smooth' }); }}>Vincular mi cuenta</a> para que tus avistajes salgan al instante.</p>{/if}
    {#if app.settings.sightings && sightStatus === 'off'}<p class="help">misionmascota.org no está recibiendo avistajes ahora: se mandan cuando vuelva a recibirlos.</p>{/if}
    <Toggle title="Constancias de la red" checked={app.settings.spread} onchange={(on) => updateSettings({ spread: on })}>
      Cuando un caso publicado en misionmascota.org pasa en persona de un teléfono a otro, los dos firman una constancia. Mandarlas al sitio sube esos casos en el muro. El sitio ve qué teléfono le pasó qué caso a cuál y en qué semana (por sus claves, sin nombres ni contactos), y quién se cruzó con quién. Apagado, mandás solo las de tus propios casos.
    </Toggle>
    <div id="estadisticas">
      <Toggle title="Estadísticas de uso" checked={app.settings.stats} onchange={(on) => ((statsShown = ''), updateSettings({ stats: on }))}>
        Una vez por día, a Misión Mascota: si abriste la app, versión y tipo de teléfono, cuántos intercambios hiciste y por qué medio, cuántos casos tenés, recibiste y pasaste, votos y avisos (solo cuántos), y tu zona aproximada (provincia y un área de unos 30 km, sacada de tu zona o tus casos, nunca del GPS). Los casos van con un código sacado de su identificador que no se puede leer, para medir cuánto y qué tan rápido viajan. Va con un número al azar propio de las estadísticas: nunca tu clave, tu nombre ni tus contactos. Si no hay conexión, se guardan hasta 30 días. Apagado, no se manda nada y se borra lo guardado.
      </Toggle>
      {#if app.settings.stats}<p><button class="btn ghost small" onclick={showStats}>{statsShown ? 'Ocultar' : 'Ver qué se envía'}</button></p>{/if}
      {#if statsShown}<pre class="stats">{statsShown}</pre><p class="help">Los identificadores de los casos se reemplazan por su código al enviarse.</p>{/if}
    </div>
    <Toggle title="Importación automática" checked={app.settings.autoImport !== 'off'} onchange={(on) => setPreset(on ? 'small' : 'off')}>
      Trae casos públicos de misionmascota.org en segundo plano cuando hay conexión.
    </Toggle>
    {#if app.settings.autoImport !== 'off'}
      <div class="seg">
        <label class:on={app.settings.autoImport === 'small'}><input type="radio" name="autoimport" checked={app.settings.autoImport === 'small'} onchange={() => setPreset('small')} />Pequeña</label>
        <label class:on={app.settings.autoImport === 'big'}><input type="radio" name="autoimport" checked={app.settings.autoImport === 'big'} onchange={() => setPreset('big')} />Grande</label>
      </div>
      <p class="help">{app.settings.autoImport === 'small' ? '30 km a tu alrededor, último mes, cada día. Gasta pocos datos.' : 'Todo el país, últimos 4 meses, cada 3 días. Más casos para llevar y compartir.'}</p>
    {/if}
  </div>
  <p class="help">Importar a mano, publicar un caso en el sitio o buscar coincidencias ahí también usan internet, pero solo cuando los tocás.</p>
</section>

<section class="box">
  <h2>Casos revisados</h2>
  <p class="help">En la lista, deslizá un caso a la derecha para marcarlo como revisado: se ve más apagado y te lo salteás. Deslizalo otra vez para desmarcarlo.</p>
  <button class="btn" onclick={clearChecked} disabled={!checkedCount()}>{checkedCount() ? `Desmarcar todos (${checkedCount()})` : 'Ningún caso revisado'}</button>
</section>

<section class="box">
  <h2>Mi zona</h2>
  <p class="help">Al compartir, otros teléfonos te pasan solo casos de tu zona. También limita lo que importás.</p>
  <div class="seg">
    <label class:on={area.mode === 'all'}><input type="radio" bind:group={area.mode} value="all" onchange={saveArea} />Todo el país</label>
    <label class:on={area.mode === 'province'}><input type="radio" bind:group={area.mode} value="province" onchange={saveArea} />Provincia</label>
    <label class:on={area.mode === 'radius'}><input type="radio" bind:group={area.mode} value="radius" onchange={saveArea} />Cerca mío</label>
  </div>
  {#if area.mode === 'province'}
    <select bind:value={area.state} onchange={saveArea} aria-label="Provincia">
      <option value={undefined}>Elegí…</option>
      {#each PROVINCES as p}<option value={p}>{p}</option>{/each}
    </select>
  {:else if area.mode === 'radius'}
    <button class="btn" onclick={useHere}>{area.lat != null ? 'Actualizar mi ubicación' : 'Usar mi ubicación'}</button>
    <label>Radio: {area.r} km <input type="range" min="5" max="300" step="5" bind:value={area.r} onchange={saveArea} /></label>
    <MapBox
      pick={area.lat != null && area.lng != null ? { lat: area.lat, lng: area.lng } : null}
      ring={area.r * 1000}
      onpick={(p) => { area = { ...area, lat: p.lat, lng: p.lng }; void saveArea(); }}
      height="260px"
      label="Mi zona en el mapa"
    />
    <p class="help">{area.lat != null ? 'Revisá que el círculo cubra tu zona. Tocá el mapa para mover el centro.' : 'Usá tu ubicación o tocá el mapa para marcar el centro de tu zona.'}</p>
  {/if}
</section>

<section class="box" id="contacto">
  <h2>Cómo contactarte</h2>
  <h3 class="ch-head"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></g></svg>Públicos</h3>
  <p class="help">Viajan con tus casos a todos los teléfonos que los reciban, y no se pueden borrar de ellos. Usá datos que no te moleste mostrar: tu Instagram, tu usuario de misionmascota.org, un email que no te importe compartir. En cada caso elegís cuáles mostrar.</p>
  <ChannelList list={app.channels.pub} open onchange={(pub) => setChannels({ ...app.channels, pub })} />
  <h3 class="ch-head"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></g></svg>Privados</h3>
  <p class="help">Quedan solo en este teléfono y nunca viajan con tus casos. Quien crea tener a tu mascota te manda un aviso por la app; vos elegís a quién mostrarle cuál.</p>
  <ChannelList list={app.channels.priv} open={false} onchange={(priv) => setChannels({ ...app.channels, priv })} />
</section>

{#if liveSessions.length}
<section class="box" id="recibidos">
  <h2>Casos recibidos</h2>
  <p class="help">Lo que te llegó en los últimos 30 días, por intercambio. Si algo no corresponde, deshacelo o bloqueá a quien lo publicó.</p>
  {#each liveSessions as x (x.s)}
    <details>
      <summary>{when(x.t)} · {x.how || 'intercambio'}{x.p ? ` · ${nameOf(x.p, app.contacts)}` : ''}</summary>
      <SyncSummary session={x} compact />
    </details>
  {/each}
</section>
{/if}

{#if blocked.length}
<section class="box">
  <h2>Personas bloqueadas</h2>
  <p class="help">No ves ni pasás sus casos, votos ni avisos. Al desbloquear vuelven a llegar; lo que se borró al bloquear vuelve solo si otro teléfono o el sitio lo manda de nuevo.</p>
  <ul class="blocked">
    {#each blocked as { pk, info } (pk)}
      {@const bc = info?.c ? caseById(info.c) : undefined}
      <li>
        <span><PersonChip {pk} link />
          {#if info}<small>Bloqueada el {new Date(info.t).toLocaleDateString('es-AR', { dateStyle: 'short' })}{#if info.c} · en {#if bc}<a href="#/caso/{encodeURIComponent(bc.id)}">{SPECIES[bc.sp]} {KIND[bc.kind].toLowerCase()}{bc.name ? ` · ${bc.name}` : ''}</a>{:else}un caso que ya no está en este teléfono{/if}{/if}</small>{/if}
        </span>
        <button class="btn small" onclick={() => unblock(pk)}>Desbloquear</button>
      </li>
    {/each}
  </ul>
</section>
{/if}

<section class="box">
  <h2>misionmascota.org</h2>
  <p class="help">Trae los casos públicos de tu zona de los últimos {app.settings.importDays} días. Después funcionan sin conexión y viajan a otros teléfonos cuando compartís. Última importación: {lastImport}.</p>
  <p class="help">Importación automática: {app.settings.autoImport === 'off' ? 'apagada' : app.settings.autoImport === 'small' ? 'pequeña' : 'grande'}. Se cambia en <a href="#/ajustes" onclick={(e) => { e.preventDefault(); document.getElementById('internet')?.scrollIntoView({ behavior: 'smooth' }); }}>Funciones con internet</a>.</p>
  <label>Días hacia atrás
    <select value={app.settings.importDays} onchange={(e) => updateSettings({ importDays: +(e.target as HTMLSelectElement).value })}>
      {#each [15, 30, 60, 120] as d}<option value={d}>{d}</option>{/each}
    </select>
  </label>
  {#if importing}
    <p>Página {importing.page}/{importing.pages} · {importing.added} nuevos · {importing.updated} actualizados</p>
    <button class="btn" onclick={() => abort?.abort()}>Detener</button>
  {:else}
    <button class="btn primary" onclick={runImport} disabled={!app.online}>{app.online ? 'Importar casos' : 'Necesita conexión'}</button>
  {/if}
</section>

{#if staff || staffOpen}
  <section class="box" id="cuenta">
    <h2>Tu cuenta de misionmascota.org</h2>
    {#if staff}
      <p class="help">Vinculado a la cuenta de <strong>{staff.user}</strong> como «{staff.name}» desde el {new Date(staff.at).toLocaleDateString('es-AR')}.</p>
      {#if staff.skips !== false}
        <p class="help">Tus avistajes se publican al instante en misionmascota.org y quedan a tu nombre.</p>
      {:else}
        <p class="help">{staff.whyNot ?? 'Por ahora tus avistajes los revisa el equipo antes de mostrarlos.'}</p>
      {/if}
      {#if staff.staff !== false}<a class="btn primary" href="#/revision">Revisar avistajes de la app</a>{/if}
      {#if staffUnlinkAsk}
        <p class="help">¿Desvincular este teléfono? Para volver a vincularlo vas a necesitar un código nuevo.</p>
        <div class="row">
          <button class="btn" onclick={() => (staffUnlinkAsk = false)} disabled={staffBusy}>Cancelar</button>
          <button class="btn danger" onclick={staffUnlink} disabled={staffBusy}>Desvincular</button>
        </div>
      {:else}
        <button class="btn" onclick={() => (staffUnlinkAsk = true)}>Desvincular este teléfono</button>
      {/if}
    {:else}
      <p class="help"><strong>Tus avistajes, al instante.</strong> Sin cuenta, los animales que ves y cargás acá los revisa el equipo de misionmascota.org antes de mostrarlos{reviewHours ? ` (hasta ${reviewHours} h)` : ''}. Con tu cuenta vinculada se publican enseguida y quedan a tu nombre: llegan antes a las familias que buscan.</p>
      <p class="help">1. En el sitio, con tu cuenta (o creá una), entrá a <a href={siteLink(STAFF_PAGE)} target="_blank" rel="noopener">Mi cuenta → App del teléfono</a> y pedí un código. 2. Escribilo acá.</p>
      <p class="help">El teléfono hace una clave solo para esto, que nunca sale de él ni va en los respaldos. Al mandar un avistaje firma con las dos claves, así que el sitio sabe que los avistajes de este teléfono son tuyos. Lo que viaja de teléfono a teléfono no cambia.</p>
      <label>Código
        <input type="text" bind:value={staffCode} autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="ABCD 2345" />
      </label>
      <label>Nombre de este teléfono
        <input type="text" bind:value={staffName} maxlength={NAME_MAX} placeholder="Por ejemplo: Moto de Ana" />
      </label>
      {#if staffError}<p class="help error" role="alert">{staffError}</p>{/if}
      <button class="btn primary" onclick={staffLink} disabled={!app.online || staffBusy || !staffCode.trim() || !staffName.trim()}>
        {app.online ? (staffBusy ? 'Vinculando…' : 'Vincular') : 'Necesita conexión'}
      </button>
    {/if}
  </section>
{/if}

<section class="box">
  <h2>Comparaciones</h2>
  <label>Mostrar desde: {app.settings.minScore}%
    <input type="range" min="50" max="100" value={app.settings.minScore} onchange={(e) => updateSettings({ minScore: +(e.target as HTMLInputElement).value })} />
  </label>
  <p class="help">Las comparaciones con menos parecido no se muestran ni avisan. Bajalo para ver más candidatos; subilo para ver solo los más parecidos.</p>
</section>

<section class="box">
  <h2>Compartir</h2>
  <label class="check"><input type="checkbox" checked={app.settings.hdPhotos} onchange={(e) => setHd((e.target as HTMLInputElement).checked)} />
    <span>Fotos en alta calidad<small>Se reciben solo con conexión directa. Ocupan más lugar: desactivalo para liberar espacio (tus casos conservan las suyas).</small></span></label>
  <label class="check"><input type="checkbox" checked={app.settings.qrPhotos} onchange={(e) => updateSettings({ qrPhotos: (e.target as HTMLInputElement).checked })} />
    <span>Fotos chicas también por código QR<small>Más lento. Con conexión directa las fotos siempre viajan.</small></span></label>
  <label>Velocidad del código animado: {app.settings.fps} cuadros/s
    <input type="range" min="2" max="12" value={app.settings.fps} onchange={(e) => updateSettings({ fps: +(e.target as HTMLInputElement).value })} />
  </label>
  <p class="help">Si el otro teléfono no llega a leerlo, bajá la velocidad.</p>
</section>

<section class="box">
  <h2>Respaldo</h2>
  <p class="help">Guarda tus casos y tu identidad en un archivo, para pasarlos a otro teléfono. El archivo permite editar tus casos: guardalo en un lugar seguro.</p>
  <div class="row">
    <button class="btn" onclick={backup}>Descargar respaldo</button>
    <label class="btn file">Restaurar<input type="file" accept=".mmbak,application/octet-stream" onchange={restore} /></label>
  </div>
</section>

{#if DONATE_URL}
<section class="box">
  <h2>¿Te sirve la app?</h2>
  <p class="help">Si Misión Mascota te ayudó o te gusta, podés invitarnos un cafecito para mantenerla funcionando. Ahí también podés dejarnos un mensaje con tus comentarios o sugerencias.</p>
  <a class="btn primary" href={DONATE_URL} target="_blank" rel="noopener">☕ Invitanos un cafecito</a>
</section>
{/if}

<section class="box">
  <h2>Este teléfono</h2>
  <p class="help">{app.cases.length} casos guardados{usage ? ` · ${usage}` : ''}.</p>
  <p class="help">Tu identidad firma tus casos para que nadie más pueda cambiarlos. Código de verificación: <code>{verifyCode(app.pk)}</code></p>
  {#if app.update}
    <button class="btn primary" onclick={app.update}>Actualizar a la nueva versión</button>
  {/if}
  <div class="row">
    <a class="btn small" href="#/intro">Ver cómo funciona</a>
    <a class="btn small" href="#/contactos">Contactos</a>
  </div>
  <p class="help">Versión {versionLabel} · Datos en formato abierto <a href={siteLink('https://misionmascota.org/desarrolladores/estandar')} target="_blank" rel="noopener">MEIDAM-AR</a>.
    Software libre (<a href={SOURCE_URL} target="_blank" rel="noopener">código fuente</a>, licencia AGPL-3.0).</p>
</section>

<style>
  .blocked {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  .blocked li span {
    display: grid;
    gap: 0.1rem;
  }
  .blocked li small {
    color: var(--muted);
  }
  .blocked li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .toggles {
    display: grid;
    gap: 0.9rem;
  }
  .ch-head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .box {
    padding: 0.9rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
    margin-bottom: 0.9rem;
    display: grid;
    gap: 0.7rem;
  }
  .box h2,
  .box h3 {
    margin: 0;
  }
  .box h3 {
    font-size: 1rem;
  }
  .box .help {
    margin: 0;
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
    display: block;
    color: var(--muted);
  }
  .file {
    position: relative;
    overflow: hidden;
  }
  .file input {
    position: absolute;
    inset: 0;
    opacity: 0;
  }
  pre.stats {
    max-height: 18rem;
    overflow: auto;
    font-size: 0.75rem;
    padding: 0.6rem;
    border-radius: 8px;
    background: var(--card);
    white-space: pre-wrap;
    word-break: break-all;
  }
</style>
