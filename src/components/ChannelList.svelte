<script lang="ts">
  import { untrack } from 'svelte';
  import { CHANNEL_TYPES, TYPE_ORDER, MAX_CHANNELS, format, href, normalize, sameChannel, type Channel, type ChannelType } from '../lib/contact';

  /** Edits one list of contact channels: public (travel with cases) or private (stay on this phone). */
  let { list, open, onchange }: { list: Channel[]; open: boolean; onchange: (l: Channel[]) => void } = $props();

  let type = $state<ChannelType>(untrack(() => (open ? 'ig' : 'tel')));
  let value = $state('');
  let error = $state('');
  const warnPhone = $derived(open && type === 'tel');

  function add(e: Event) {
    e.preventDefault();
    const n = normalize(type, value);
    if ('error' in n) return (error = n.error);
    const ch = { type, value: n.value };
    if (list.some((x) => sameChannel(x, ch))) return (error = 'Ya está en la lista');
    error = '';
    value = '';
    onchange([...list, ch]);
  }
</script>

{#if list.length}
  <ul>
    {#each list as ch, i (format(ch))}
      {@const link = href(ch)}
      <li>
        <span><small>{CHANNEL_TYPES[ch.type].label}</small>{#if link}<a href={link} target="_blank" rel="noopener">{ch.value}</a>{:else}{ch.value}{/if}</span>
        <button class="icon" type="button" onclick={() => onchange(list.filter((_, j) => j !== i))} aria-label="Quitar {format(ch)}">×</button>
      </li>
    {/each}
  </ul>
{:else}
  <p class="help">{open ? 'Ninguno: tus casos viajan sin contacto y te avisan por la app.' : 'Ninguno todavía.'}</p>
{/if}

{#if list.length < MAX_CHANNELS}
  <form class="add" onsubmit={add}>
    <select bind:value={type} aria-label="Tipo de contacto" onchange={() => (error = '')}>
      {#each TYPE_ORDER as t}<option value={t}>{CHANNEL_TYPES[t].label}</option>{/each}
    </select>
    <input bind:value type={CHANNEL_TYPES[type].input} placeholder={CHANNEL_TYPES[type].placeholder} maxlength="100" aria-label="Dato de contacto" autocomplete="off" />
    <button class="btn small" type="submit">Agregar</button>
  </form>
  {#if warnPhone}
    <p class="help warn">Un teléfono público viaja a todos los teléfonos que reciban tu caso y no se puede borrar de ellos: puede traerte llamadas de estafadores. Mejor guardalo como contacto privado y compartilo solo con quien te avise.</p>
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
{/if}

<style>
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.4rem;
  }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: 10px;
  }
  li span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  li small {
    display: block;
    color: var(--muted);
  }
  .add {
    display: grid;
    grid-template-columns: 1fr auto;
    grid-template-areas:
      'type type'
      'value add';
    gap: 0.4rem;
    align-items: center;
  }
  .add select {
    grid-area: type;
    min-width: 0;
  }
  .add input {
    grid-area: value;
    min-width: 0;
  }
  .add button {
    grid-area: add;
  }
  .error,
  .help {
    margin: 0;
  }
</style>
