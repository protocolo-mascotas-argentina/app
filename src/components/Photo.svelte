<script lang="ts">
  import { imageMime } from '../lib/bytes';
  import type { PetCase } from '../lib/types';

  type Src = Pick<PetCase, 'photo' | 'photoUrl' | 'sp'> & Partial<Pick<PetCase, 'hd' | 'hdUrl'>>;
  let { c, big = false, hd = false, fit = false }: { c: Src; big?: boolean; hd?: boolean; fit?: boolean } = $props();

  let src = $state<string | null>(null);
  let fallback = $state<string | null>(null); // thumbnail, if the HD remote image fails to load
  let failed = $state(false);

  $effect(() => {
    failed = false;
    fallback = null;
    const bytes = (hd && c.hd) || c.photo;
    if (bytes) {
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: imageMime(bytes) }));
      src = url;
      return () => URL.revokeObjectURL(url);
    }
    src = (hd && c.hdUrl) || c.photoUrl;
    if (src !== c.photoUrl) fallback = c.photoUrl;
  });

  function onerror() {
    if (fallback && src !== fallback) src = fallback;
    else failed = true;
  }
</script>

{#if src && !failed}
  <img class:big class:fit {src} alt="" loading={big ? 'eager' : 'lazy'} decoding="async" {onerror} />
{:else}
  <div class="none" class:big aria-hidden="true">
    <svg viewBox="0 0 24 24" width="40%" height="40%"><path fill="currentColor" d="M4.5 9.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm4-5a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm4 5a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM12 11c2.8 0 6 4.2 6 6.6 0 1.8-1.4 2.4-3 2.4-1.2 0-2-.6-3-.6s-1.8.6-3 .6c-1.6 0-3-.6-3-2.4C6 15.2 9.2 11 12 11Z"/></svg>
  </div>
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
  .big {
    aspect-ratio: 4 / 3;
    border-radius: 14px;
  }
  .none.big {
    aspect-ratio: 3 / 1; /* no photo: keep the placeholder short */
  }
  img.fit {
    aspect-ratio: auto;
    max-height: 100%;
    object-fit: contain;
    background: transparent;
    border-radius: 0;
  }
</style>
