<script lang="ts">
  import { encode } from 'uqr';
  import { onDestroy, onMount } from 'svelte';
  import { keepAwake } from '../lib/qrscan';

  let { frames, fps = 6 }: { frames: string[]; fps?: number } = $props();

  let canvas: HTMLCanvasElement;
  let index = $state(0);
  let release = () => {};
  let timer: ReturnType<typeof setInterval> | undefined;

  // Same QR version for every frame, so the code does not jump in size between frames.
  const matrices = $derived.by(() => {
    if (!frames.length) return [];
    const first = encode(frames[0], { ecc: 'L', border: 3 });
    return frames.map((f, i) => (i === 0 ? first : encode(f, { ecc: 'L', border: 3, minVersion: first.version })));
  });

  function draw(i: number) {
    const m = matrices[i];
    if (!m || !canvas) return;
    const css = canvas.clientWidth || 320;
    const px = Math.max(1, Math.floor((css * devicePixelRatio) / m.size));
    canvas.width = canvas.height = px * m.size;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#000';
    for (let y = 0; y < m.size; y++) {
      const row = m.data[y];
      for (let x = 0; x < m.size; x++) if (row[x]) g.fillRect(x * px, y * px, px, px);
    }
  }

  $effect(() => {
    const list = matrices;
    index = 0;
    draw(0);
    clearInterval(timer);
    if (list.length > 1) {
      timer = setInterval(() => {
        index = (index + 1) % list.length;
        draw(index);
      }, 1000 / fps);
    }
  });

  onMount(() => {
    keepAwake().then((r) => (release = r));
  });
  onDestroy(() => {
    clearInterval(timer);
    release();
  });
</script>

<figure class="qr">
  <canvas bind:this={canvas} aria-label="Código QR para escanear con el otro teléfono"></canvas>
  {#if frames.length > 1}
    <figcaption>Código animado · {index + 1}/{frames.length} · mantené el teléfono quieto</figcaption>
  {/if}
</figure>

<style>
  .qr {
    margin: 0 auto;
    width: min(100%, 440px);
    text-align: center;
  }
  canvas {
    width: 100%;
    aspect-ratio: 1;
    image-rendering: pixelated;
    border-radius: 12px;
    background: #fff;
    display: block;
  }
  figcaption {
    margin-top: 0.5rem;
    font-size: 0.85rem;
    color: var(--muted);
  }
</style>
