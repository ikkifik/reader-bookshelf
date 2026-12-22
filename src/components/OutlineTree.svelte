<script lang="ts">
  import type { OutlineItem } from '../lib/pdf'
  import Icon from './Icon.svelte'
  import Self from './OutlineTree.svelte'

  let { items, depth = 0, onpick }: { items: OutlineItem[]; depth?: number; onpick: (t: unknown) => void } = $props()
  let open = $state<Record<number, boolean>>({})
</script>

<ul class:root={depth === 0}>
  {#each items as it, i}
    <li>
      <div class="row" style:padding-left="{depth * 14 + 4}px">
        {#if it.children.length}
          <button class="tw" class:open={open[i] ?? depth < 1} onclick={() => (open[i] = !(open[i] ?? depth < 1))} aria-label="Toggle">
            <Icon name="chevronRight" size={13} />
          </button>
        {:else}
          <span class="tw"></span>
        {/if}
        <button class="lbl" disabled={it.target == null} onclick={() => onpick(it.target)} title={it.label}>{it.label}</button>
      </div>
      {#if it.children.length && (open[i] ?? depth < 1)}
        <Self items={it.children} depth={depth + 1} {onpick} />
      {/if}
    </li>
  {/each}
</ul>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  ul.root { padding: 6px; }
  .row { display: flex; align-items: center; border-radius: 6px; }
  .row:hover { background: var(--hover); }
  .tw { width: 20px; height: 26px; display: flex; align-items: center; justify-content: center; color: var(--muted); flex: none; }
  .tw :global(svg) { transition: transform 0.12s; }
  .tw.open :global(svg) { transform: rotate(90deg); }
  .lbl { flex: 1; text-align: left; padding: 4px 6px 4px 2px; font-size: 13px; line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lbl:disabled { color: var(--muted); cursor: default; }
</style>
