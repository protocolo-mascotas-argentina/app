<script lang="ts">
  import { imageMime } from '../lib/bytes';

  /** Shows image bytes held on this phone. With no bytes, a placeholder saying the photo is not here yet. */
  let { bytes, fit = false }: { bytes: Uint8Array | null; fit?: boolean } = $props();

  let src = $state<string | null>(null);
  $effect(() => {
    if (!bytes) return void (src = null);
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: imageMime(bytes) }));
    src = url;
    return () => URL.revokeObjectURL(url);
  });
</script>

{#if src}
  <img class:fit {src} alt="" decoding="async" />
{:else}
  <div class="none" title="Foto todavía no recibida">…</div>
{/if}

<style>
  img,
  .none {
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    border-radius: 10px;
    background: var(--soft);
    display: grid;
    place-items: center;
    color: var(--muted);
  }
  img.fit {
    aspect-ratio: auto;
    max-height: 100%;
    object-fit: contain;
    background: transparent;
    border-radius: 0;
  }
</style>
