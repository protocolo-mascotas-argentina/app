<script lang="ts">
  import type { Sex } from '../lib/types';
  import { SEX } from '../lib/vocab';

  let { sex, size = 14 }: { sex: Sex; size?: number } = $props();
</script>

{#if sex === 'M'}
  <svg class="sex m" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={SEX.M}>
    <circle cx="10" cy="14" r="6" />
    <path d="M14.5 9.5L20 4M14.5 4H20v5.5" />
  </svg>
{:else if sex === 'F'}
  <svg class="sex f" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={SEX.F}>
    <circle cx="12" cy="9" r="6" />
    <path d="M12 15v7M8.5 18.5h7" />
  </svg>
{/if}

<style>
  .sex {
    display: inline-block;
    vertical-align: -0.15em;
    margin-right: 0.25em;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    flex: none;
  }
  .m {
    color: #2b7bd6;
  }
  .f {
    color: #e0559a;
  }
  :global([data-theme='dark']) .m {
    color: #6aa8f0;
  }
  :global([data-theme='dark']) .f {
    color: #f28cbf;
  }
</style>
