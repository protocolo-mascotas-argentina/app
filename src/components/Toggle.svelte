<script lang="ts">
  import type { Snippet } from 'svelte';

  /** A setting row with an on/off switch: title, optional help below, switch on the right. */
  let { checked, onchange, title, children }: { checked: boolean; onchange: (on: boolean) => void; title: string; children?: Snippet } = $props();
</script>

<label class="tg">
  <span class="txt"><b>{title}</b>{#if children}<small>{@render children()}</small>{/if}</span>
  <input type="checkbox" role="switch" {checked} onchange={(e) => onchange((e.target as HTMLInputElement).checked)} />
  <span class="sw" aria-hidden="true"></span>
</label>

<style>
  .tg {
    display: flex;
    align-items: flex-start;
    gap: 0.8rem;
    cursor: pointer;
  }
  .txt {
    flex: 1;
    display: grid;
    gap: 0.15rem;
  }
  .txt b {
    font-weight: 600;
  }
  .txt small {
    color: var(--muted);
  }
  input {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  .sw {
    flex: none;
    position: relative;
    width: 2.9rem;
    height: 1.7rem;
    margin-top: 0.05rem;
    border-radius: 999px;
    background: var(--line);
    transition: background 0.18s ease;
  }
  .sw::after {
    content: '';
    position: absolute;
    top: 0.2rem;
    left: 0.2rem;
    width: 1.3rem;
    height: 1.3rem;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.3);
    transition: transform 0.18s ease;
  }
  input:checked + .sw {
    background: var(--accent);
  }
  input:checked + .sw::after {
    transform: translateX(1.2rem);
  }
  input:focus-visible + .sw {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .sw,
    .sw::after {
      transition: none;
    }
  }
</style>
