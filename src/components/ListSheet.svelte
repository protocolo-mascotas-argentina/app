<script lang="ts">
  import { app, toast, updateSettings } from '../lib/app.svelte';
  import { LIST_DEFAULTS, type ListPrefs } from '../lib/arrange';
  import { here } from '../lib/geo';
  import { COLORS, SIZE } from '../lib/vocab';

  let { open = $bindable(false), count }: { open: boolean; count: number } = $props();

  const p = $derived(app.settings.list);
  let locating = $state(false);
  let panel = $state<HTMLElement>();

  const set = (patch: Partial<ListPrefs>) => updateSettings({ list: { ...app.settings.list, ...patch } });
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

  const ORDERS: { by: ListPrefs['by']; label: string }[] = [
    { by: 'date', label: 'Más recientes' },
    { by: 'near', label: 'Más cerca' },
    { by: 'size', label: 'Más chicos' },
    { by: 'sizeDesc', label: 'Más grandes' },
  ];
  const PERIODS = [
    { d: 0, label: 'Cualquier fecha' },
    { d: 3, label: '3 días' },
    { d: 7, label: '7 días' },
    { d: 30, label: '30 días' },
  ];

  /** Asks for the location each time "near" is picked; falls back to the zone set in Ajustes. */
  async function near() {
    const a = app.settings.area;
    const zone = a.mode === 'radius' && a.lat != null && a.lng != null ? { lat: a.lat, lng: a.lng } : undefined;
    set({ by: 'near', at: p.at ?? zone });
    locating = true;
    try {
      set({ by: 'near', at: await here() });
    } catch (e) {
      if (!p.at) {
        set({ by: 'date' });
        toast(`${(e as Error).message}. Sin ubicación no se puede ordenar por cercanía.`);
      }
    } finally {
      locating = false;
    }
  }

  $effect(() => {
    if (!open) return;
    panel?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (open = false);
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  });
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="scrim" onclick={() => (open = false)}></div>
  <div class="sheet" role="dialog" aria-modal="true" aria-label="Ordenar y filtrar" tabindex="-1" bind:this={panel}>
    <div class="grab" aria-hidden="true"></div>

    <h3>Ordenar</h3>
    <div class="chips wrap">
      {#each ORDERS as o}
        <button class:on={p.by === o.by} aria-pressed={p.by === o.by} onclick={() => (o.by === 'near' ? near() : set({ by: o.by }))}>
          {o.label}{o.by === 'near' && locating ? '…' : ''}
        </button>
      {/each}
    </div>

    <h3>Primero estos colores</h3>
    <div class="swatches" role="group" aria-label="Colores">
      {#each COLORS as c}
        {@const on = p.colors.includes(c.hex)}
        <button class:on aria-pressed={on} aria-label={c.name} title={c.name} style:background={c.hex} onclick={() => set({ colors: toggle(p.colors, c.hex) })}>
          {#if on}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>{/if}
        </button>
      {/each}
    </div>

    <h3>Tamaño</h3>
    <div class="chips wrap">
      {#each [1, 2, 3, 4, 5] as s}
        <button class:on={p.sizes.includes(s)} aria-pressed={p.sizes.includes(s)} onclick={() => set({ sizes: toggle(p.sizes, s) })}>{SIZE[s]}</button>
      {/each}
    </div>

    <h3>Sexo</h3>
    <div class="chips wrap">
      <button class:on={!p.sex} onclick={() => set({ sex: '' })}>Todos</button>
      <button class:on={p.sex === 'M'} onclick={() => set({ sex: p.sex === 'M' ? '' : 'M' })}>Machos</button>
      <button class:on={p.sex === 'F'} onclick={() => set({ sex: p.sex === 'F' ? '' : 'F' })}>Hembras</button>
    </div>

    <h3>Publicados en los últimos</h3>
    <div class="chips wrap">
      {#each PERIODS as x}
        <button class:on={p.days === x.d} aria-pressed={p.days === x.d} onclick={() => set({ days: x.d })}>{x.label}</button>
      {/each}
    </div>

    <h3>Revisados</h3>
    <div class="chips wrap">
      <button class:on={!p.hideChecked} aria-pressed={!p.hideChecked} onclick={() => set({ hideChecked: false })}>Mostrar apagados</button>
      <button class:on={p.hideChecked} aria-pressed={p.hideChecked} onclick={() => set({ hideChecked: true })}>Ocultar</button>
    </div>

    <div class="foot">
      <button class="btn ghost" onclick={() => set({ ...LIST_DEFAULTS, at: p.at })}>Restablecer</button>
      <button class="btn primary" onclick={() => (open = false)}>Ver {count} caso{count === 1 ? '' : 's'}</button>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 0.35);
    z-index: 30;
    animation: fade 0.15s ease-out;
  }
  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    max-width: 640px;
    margin: 0 auto;
    max-height: 85vh;
    overflow-y: auto;
    background: var(--card);
    border-radius: 18px 18px 0 0;
    padding: 0.4rem 1rem calc(0.9rem + env(safe-area-inset-bottom));
    z-index: 31;
    outline: none;
    animation: up 0.18s ease-out;
  }
  .grab {
    width: 2.5rem;
    height: 4px;
    border-radius: 2px;
    background: var(--line);
    margin: 0.2rem auto 0.4rem;
  }
  h3 {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--muted);
    margin: 0.85rem 0 0.4rem;
  }
  .chips.wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .swatches {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .swatches button {
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 50%;
    border: 1px solid rgb(0 0 0 / 0.25);
    display: grid;
    place-items: center;
    padding: 0;
    cursor: pointer;
  }
  .swatches button.on {
    box-shadow:
      0 0 0 2px var(--card),
      0 0 0 4px var(--accent);
  }
  .swatches svg {
    width: 1.1rem;
    height: 1.1rem;
    fill: none;
    stroke: #fff;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
    filter: drop-shadow(0 0 1.5px rgb(0 0 0 / 0.9));
  }
  .foot {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 1.1rem;
  }
  .foot .primary {
    flex: 1;
  }
  @keyframes up {
    from {
      transform: translateY(100%);
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
</style>
