<script lang="ts" module>
  export interface MenuItem {
    label?: string
    icon?: string
    danger?: boolean
    checked?: boolean
    color?: string
    sep?: boolean
    heading?: string
    action?: () => void
  }
</script>

<script lang="ts">
  import Icon from './Icon.svelte'
  let { x, y, items, onclose }: { x: number; y: number; items: MenuItem[]; onclose: () => void } = $props()
  let el: HTMLDivElement | undefined = $state()
  let pos = $state({ left: 0, top: 0 })

  $effect(() => {
    if (!el) return
    const r = el.getBoundingClientRect()
    pos = {
      left: Math.min(x, window.innerWidth - r.width - 8),
      top: Math.min(y, window.innerHeight - r.height - 8),
    }
  })
</script>

<svelte:window
  onkeydown={(e) => e.key === 'Escape' && onclose()}
  onblur={onclose}
/>
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="backdrop" onclick={onclose} oncontextmenu={(e) => { e.preventDefault(); onclose() }}></div>
<div class="popover" bind:this={el} style:left="{pos.left}px" style:top="{pos.top}px" role="menu">
  {#each items as it}
    {#if it.sep}
      <div class="menu-sep"></div>
    {:else if it.heading}
      <div class="menu-label">{it.heading}</div>
    {:else}
      <button class="menu-item" class:danger={it.danger} role="menuitem"
        onclick={() => { it.action?.(); onclose() }}>
        {#if it.color}
          <span class="dot" style:background={it.color}></span>
        {:else if it.icon}
          <Icon name={it.icon} size={15} />
        {/if}
        <span class="lbl">{it.label}</span>
        {#if it.checked}<Icon name="check" size={14} />{/if}
      </button>
    {/if}
  {/each}
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 99; }
  .lbl { flex: 1; }
  .dot { width: 12px; height: 12px; border-radius: 50%; flex: none; }
</style>
