<script lang="ts">
  import type { Snippet } from 'svelte';

  /**
   * Swipe a card sideways to act on it. Vertical scrolling stays native (touch-action: pan-y).
   * dir 'left' (discard): a drag past the threshold slides the card out and calls onswipe; a × button
   * does the same, for mouse, keyboard and anyone who does not swipe.
   * dir 'right' (mark): the card springs back in place and onswipe runs; the page offers another way to do it.
   */
  let {
    children,
    onswipe,
    label = 'Descartar',
    dir = 'left',
  }: { children: Snippet; onswipe: () => void; label?: string; dir?: 'left' | 'right' } = $props();
  const right = $derived(dir === 'right');

  let el: HTMLDivElement;
  let dx = $state(0);
  let dragging = $state(false);
  let gone = $state(false);
  let x0 = 0;
  let y0 = 0;
  let pid = -1;
  let mode: '' | 'h' | 'v' = '';
  let swallowClick = false;

  const threshold = () => Math.min(el.offsetWidth * 0.35, 140);

  // Safari can claim a sideways touch for its own gestures (history swipe, scrolling) despite touch-action
  // and cancel the pointer stream. Once the drag is ours, keep the touch from doing anything native.
  $effect(() => {
    const stop = (e: TouchEvent) => mode === 'h' && e.cancelable && e.preventDefault();
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  });

  function down(e: PointerEvent) {
    if (gone || (e.pointerType === 'mouse' && e.button !== 0)) return;
    x0 = e.clientX;
    y0 = e.clientY;
    pid = e.pointerId;
    mode = '';
  }

  function move(e: PointerEvent) {
    if (e.pointerId !== pid) return;
    const x = e.clientX - x0;
    const y = e.clientY - y0;
    if (!mode) {
      if (Math.abs(x) < 8 && Math.abs(y) < 8) return;
      mode = Math.abs(x) > Math.abs(y) * 1.2 ? 'h' : 'v';
      if (mode === 'h') {
        el.setPointerCapture(pid);
        dragging = true;
      }
    }
    if (mode === 'h') dx = (right ? x > 0 : x < 0) ? x : x / 5; // the other way does nothing: resist
  }

  function up(e: PointerEvent) {
    if (e.pointerId !== pid) return;
    pid = -1;
    if (mode !== 'h') return;
    mode = '';
    dragging = false;
    swallowClick = true; // the click that ends a drag must not open the card
    setTimeout(() => (swallowClick = false), 50);
    const past = right ? dx > threshold() : dx < -threshold();
    if (e.type === 'pointercancel' || !past) dx = 0;
    else if (right) {
      dx = 0;
      onswipe();
    } else out();
  }

  function out() {
    gone = true;
    dx = -el.offsetWidth - 24;
    setTimeout(onswipe, 180);
  }

  function click(e: MouseEvent) {
    if (!swallowClick) return;
    e.preventDefault();
    e.stopPropagation();
  }

  const progress = $derived(Math.min(1, (right ? dx : -dx) / 120));
</script>

<div
  class="swipe"
  bind:this={el}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onclickcapture={click}
  ondragstart={(e) => e.preventDefault()}
  role="group"
>
  <div class="under" class:right style:opacity={progress} aria-hidden="true">
    <span style:transform="scale({0.8 + 0.2 * progress})">{label}</span>
  </div>
  <div class="slide" class:dragging style:transform="translateX({dx}px)">
    {@render children()}
  </div>
  {#if !right}
    <button class="kb" class:hide={dx !== 0} onclick={out} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
  {/if}
</div>

<style>
  .swipe {
    position: relative;
    touch-action: pan-y;
    border-radius: 14px;
    overflow: hidden;
    user-select: none;
    -webkit-user-select: none;
  }
  .under {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-right: 1.1rem;
    border-radius: 14px;
    background: var(--danger);
    color: #fff;
    font-weight: 700;
  }
  .under.right {
    justify-content: flex-start;
    padding: 0 0 0 1.1rem;
    background: var(--accent);
    color: var(--accent-ink);
  }
  .slide {
    position: relative;
    transition: transform 0.18s ease-out;
    will-change: transform;
  }
  .slide.dragging {
    transition: none;
  }
  /* List rows: centred on the right edge, with room kept in the card so it covers nothing. */
  .kb {
    position: absolute;
    top: 50%;
    right: 0.45rem;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    border: 1px solid var(--line);
    background: var(--soft);
    color: var(--muted);
    cursor: pointer;
  }
  .kb:hover,
  .kb:focus-visible {
    color: #fff;
    background: var(--danger);
    border-color: var(--danger);
  }
  .kb.hide {
    opacity: 0;
    pointer-events: none;
  }
  .swipe:has(.kb) :global(.card:not(.grid)) {
    padding-right: 3.2rem;
  }
  /* Photo tiles: on the photo's corner. */
  .swipe:has(:global(.card.grid)) .kb {
    top: 0.4rem;
    right: 0.4rem;
    transform: none;
    border-color: transparent;
    background: rgb(0 0 0 / 0.55);
    color: #fff;
  }
  .swipe:has(:global(.card.grid)) .kb:hover,
  .swipe:has(:global(.card.grid)) .kb:focus-visible {
    background: var(--danger);
  }
</style>
