<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { Collector } from '../lib/frames';
  import { unpack } from '../lib/codec';
  import { getDetector, keepAwake, openCamera } from '../lib/qrscan';

  let { onmessage, hint = 'Apuntá la cámara al código del otro teléfono' }: { onmessage: (msg: any) => void; hint?: string } = $props();

  let video = $state() as HTMLVideoElement;
  let stream: MediaStream | null = null;
  let error = $state('');
  let have = $state(0);
  let total = $state(0);
  let alive = true;
  let release = () => {};
  const collector = new Collector();

  onMount(async () => {
    release = await keepAwake();
    try {
      const [det] = await Promise.all([getDetector(), openCamera(video).then((s) => (stream = s))]);
      if (!alive) return stream?.getTracks().forEach((t) => t.stop());
      const loop = async () => {
        if (!alive) return;
        try {
          if (video.readyState >= 2) {
            for (const code of await det.detect(video)) {
              const p = collector.add(code.rawValue);
              if (!p) continue;
              have = p.have;
              total = p.total;
              if (p.done) {
                navigator.vibrate?.(60);
                onmessage(await unpack(p.done));
                have = total = 0;
              }
            }
          }
        } catch {
          /* unreadable frame: keep going */
        }
        setTimeout(loop, 60);
      };
      loop();
    } catch (e) {
      const name = (e as Error).name;
      error =
        name === 'NotAllowedError'
          ? 'Sin permiso para usar la cámara. Habilitalo en los ajustes del navegador.'
          : name === 'NotFoundError'
            ? 'Este dispositivo no tiene cámara.'
            : 'No se pudo abrir la cámara.';
    }
  });

  onDestroy(() => {
    alive = false;
    release();
    stream?.getTracks().forEach((t) => t.stop());
  });
</script>

<div class="reader">
  {#if error}
    <p class="error">{error}</p>
  {:else}
    <div class="view">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} playsinline muted></video>
      <div class="frame" aria-hidden="true"></div>
    </div>
    <p class="hint">{hint}</p>
    {#if total > 1}
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax={total} aria-valuenow={have}>
        <div style:width="{(have / total) * 100}%"></div>
      </div>
      <p class="hint">Recibiendo {have}/{total}</p>
    {/if}
  {/if}
</div>

<style>
  .view {
    position: relative;
    width: min(100%, 440px);
    margin: 0 auto;
    aspect-ratio: 1;
    border-radius: 16px;
    overflow: hidden;
    background: #000;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .frame {
    position: absolute;
    inset: 12%;
    border: 3px solid rgb(255 255 255 / 0.8);
    border-radius: 14px;
    box-shadow: 0 0 0 999px rgb(0 0 0 / 0.25);
  }
  .hint {
    text-align: center;
    color: var(--muted);
    font-size: 0.9rem;
    margin: 0.6rem 0 0;
  }
  .progress {
    height: 8px;
    border-radius: 4px;
    background: var(--line);
    margin: 0.8rem auto 0;
    width: min(100%, 440px);
    overflow: hidden;
  }
  .progress div {
    height: 100%;
    background: var(--brand);
    transition: width 0.15s;
  }
  .error {
    color: var(--danger);
    text-align: center;
  }
</style>
