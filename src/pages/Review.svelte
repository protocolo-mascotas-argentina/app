<script lang="ts">
  /**
   * Revisión (docs/staff.md, phase C): the app sightings waiting in misionmascota.org's review window, for a phone
   * linked to a staff account. Approve: logged-in users see it on the site. Reject: it stays with the team. Online
   * only and nothing queued: the list is the site's live state, and another moderator may get there first.
   */
  import { onMount } from 'svelte';
  import { app, toast } from '../lib/app.svelte';
  import { back, go } from '../lib/router.svelte';
  import { siteLink } from '../lib/sitelink';
  import { REASONS, type Reason } from '../lib/moderation';
  import { COAT, COLOR_BY_HEX, PATTERN, SEX, SIZE, SPECIES } from '../lib/vocab';
  import { AlreadyReviewed, fetchQueue, loadStaff, reviewSighting, StaffError, type PendingSighting } from '../lib/staff';

  let items = $state<PendingSighting[]>([]);
  let total = $state(0);
  let page = $state(1);
  let more = $state(false);
  let loading = $state(false);
  let error = $state('');
  let busy = $state<number | null>(null);
  let rejecting = $state<number | null>(null);
  let reason = $state<Reason>('spam');

  const when = (iso: string) => new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  function inHours(iso: string | null): string {
    if (!iso) return 'No se aprueba solo.';
    const h = Math.round((Date.parse(iso) - Date.now()) / 3_600_000);
    return h <= 0 ? 'Se aprueba solo en cualquier momento.' : `Se aprueba solo en ${h} h si nadie lo revisa.`;
  }
  const place = (s: PendingSighting) => [s.case.zone, s.case.city, s.case.state].filter(Boolean).join(', ') || 'Sin lugar escrito';
  const traits = (s: PendingSighting) =>
    [
      SPECIES[s.case.sp],
      s.case.sex && s.case.sex !== 'U' ? SEX[s.case.sex] : null,
      s.case.size ? SIZE[s.case.size] : null,
      s.case.coat != null ? `pelo ${COAT[s.case.coat]?.toLowerCase()}` : null,
      s.case.pat ? PATTERN[s.case.pat] : null,
      s.case.breed || null,
      s.case.collar === 'Y' ? 'con collar' : null,
    ].filter(Boolean).join(' · ');

  async function load(p = 1) {
    if (!app.online) {
      error = 'Revisar necesita conexión.';
      return;
    }
    loading = true;
    error = '';
    try {
      const q = await fetchQueue(p);
      items = p === 1 ? q.items : [...items, ...q.items];
      total = q.total;
      page = q.page;
      more = q.more;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      if (e instanceof StaffError && e.gone) {
        toast(e.message, 6000);
        go('ajustes');
      }
    } finally {
      loading = false;
    }
  }

  async function act(s: PendingSighting, verdict: 'approve' | 'reject') {
    busy = s.id;
    try {
      await reviewSighting(s.id, verdict, verdict === 'reject' ? reason : undefined);
      toast(verdict === 'approve' ? 'Aprobado: ya lo ven los usuarios registrados' : 'Rechazado: queda solo para el equipo');
      drop(s);
    } catch (e) {
      if (e instanceof AlreadyReviewed) {
        toast(`Ya estaba ${e.status === 'approved' ? 'aprobado' : 'rechazado'}${e.by ? ` por ${e.by}` : ' (pasó el plazo)'}`, 5000);
        drop(s);
      } else if (e instanceof StaffError && e.gone) {
        toast(e.message, 6000);
        go('ajustes');
      } else {
        toast(e instanceof Error ? e.message : String(e), 5000);
      }
    } finally {
      busy = null;
      rejecting = null;
    }
  }

  function drop(s: PendingSighting) {
    items = items.filter((x) => x.id !== s.id);
    total = Math.max(0, total - 1);
  }

  onMount(async () => {
    const link = await loadStaff();
    if (!link || link.staff === false) {
      go('ajustes');
      return;
    }
    await load(1);
  });
</script>

<header class="bar">
  <button class="btn ghost" onclick={back} aria-label="Volver">←</button>
  <h1>Revisión</h1>
  <button class="btn ghost" onclick={() => load(1)} disabled={loading || !app.online} aria-label="Actualizar">↻</button>
</header>

<p class="help">Avistajes que llegaron desde la app y todavía solo ve el equipo. Aprobado, lo ven los usuarios registrados en misionmascota.org. Rechazado, queda oculto. No cambia nada en los teléfonos.</p>

{#if error}<p class="help error" role="alert">{error}</p>{/if}
{#if !loading && !error && !items.length}<p class="empty">No hay avistajes por revisar.</p>{/if}
{#if total > items.length || items.length}<p class="help">{total} por revisar</p>{/if}

{#each items as s (s.id)}
  <article class="card">
    {#if s.photos.length}
      <div class="photos">
        {#each s.photos as url, i}<img src={url} alt={`Foto ${i + 1} del avistaje`} loading="lazy" referrerpolicy="no-referrer" />{/each}
      </div>
    {:else}
      <p class="help">Sin fotos.</p>
    {/if}
    <p class="traits">{traits(s)}</p>
    {#if s.case.colors?.length}
      <p class="colors">
        {#each s.case.colors as hex}<span class="sw" style:background={hex} title={COLOR_BY_HEX.get(hex)?.name ?? hex}></span>{/each}
        <span class="help">{s.case.colors.map((h) => COLOR_BY_HEX.get(h)?.name ?? h).join(', ')}</span>
      </p>
    {/if}
    <p>{place(s)}{s.case.lat != null && s.case.lng != null ? ' · con punto en el mapa' : ''}</p>
    {#if s.case.desc}<p class="desc">{s.case.desc}</p>{/if}
    <p class="help">Visto el {s.case.date ?? '—'} · llegó el {when(s.received_at)}. {inHours(s.auto_at)}</p>
    {#if s.admin_url}<a class="help" href={siteLink(s.admin_url)} target="_blank" rel="noopener">Abrir en el panel del sitio</a>{/if}

    {#if rejecting === s.id}
      <label>Motivo
        <select bind:value={reason}>
          {#each Object.entries(REASONS) as [code, label]}<option value={code}>{label}</option>{/each}
        </select>
      </label>
      <div class="row">
        <button class="btn" onclick={() => (rejecting = null)} disabled={busy === s.id}>Cancelar</button>
        <button class="btn danger" onclick={() => act(s, 'reject')} disabled={busy === s.id || !app.online}>Rechazar</button>
      </div>
    {:else}
      <div class="row">
        <button class="btn" onclick={() => (rejecting = s.id)} disabled={busy !== null || !app.online}>Rechazar…</button>
        <button class="btn primary" onclick={() => act(s, 'approve')} disabled={busy !== null || !app.online}>{busy === s.id ? 'Aprobando…' : 'Aprobar'}</button>
      </div>
    {/if}
  </article>
{/each}

{#if more}
  <button class="btn" onclick={() => load(page + 1)} disabled={loading || !app.online}>{loading ? 'Cargando…' : 'Ver más'}</button>
{:else if loading}
  <p class="help">Cargando…</p>
{/if}

<style>
  .card {
    padding: 0.9rem;
    border-radius: 14px;
    background: var(--card);
    border: 1px solid var(--line);
    margin-bottom: 0.9rem;
    display: grid;
    gap: 0.5rem;
  }
  .card p {
    margin: 0;
  }
  .photos {
    display: flex;
    gap: 0.4rem;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
  }
  .photos img {
    height: 220px;
    max-width: 85%;
    object-fit: cover;
    border-radius: 10px;
    scroll-snap-align: start;
  }
  .traits {
    font-weight: 600;
  }
  .colors {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex-wrap: wrap;
  }
  .sw {
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    border: 1px solid var(--line);
  }
  .desc {
    white-space: pre-wrap;
  }
  .empty {
    text-align: center;
    color: var(--muted);
    margin: 2rem 0;
  }
</style>
