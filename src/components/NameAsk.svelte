<script lang="ts">
  import { app, setContact, toast } from '../lib/app.svelte';
  import { untrack } from 'svelte';
  import { NAME_MAX, shortCode } from '../lib/contacts';

  /** After a live sync with a proven key: "¿Con quién compartiste?", to name it in my contacts (contacts.ts). */
  let { pk }: { pk: string } = $props();

  const had = untrack(() => app.contacts[pk]?.name ?? ''); // the name it had when the sync ended
  let name = $state(had);
  let saved = $state(!!had);

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await setContact(pk, { name });
    saved = true;
    toast('Nombre guardado. Solo lo ves vos.');
  }
</script>

<section class="box ask">
  {#if saved}
    <p>Compartiste en persona con <a href="#/persona/{encodeURIComponent(pk)}"><b>{app.contacts[pk]?.name || name}</b></a>.</p>
  {:else}
    <h2>¿Con quién compartiste?</h2>
    <p class="help">Ponele un nombre para reconocer lo que te pase. Solo lo ves vos. Su código empieza con <code>{shortCode(pk)}</code>.</p>
    <form onsubmit={save}>
      <input bind:value={name} maxlength={NAME_MAX} placeholder="Ej.: Ana del refugio" aria-label="Nombre" />
      <button class="btn primary" disabled={!name.trim()}>Guardar</button>
    </form>
  {/if}
</section>

<style>
  .ask {
    margin-top: 1rem;
    text-align: left;
  }
  form {
    display: flex;
    gap: 0.5rem;
  }
  input {
    flex: 1;
    min-width: 0;
  }
</style>
