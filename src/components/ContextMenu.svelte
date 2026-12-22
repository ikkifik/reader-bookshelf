<script lang="ts" module>
  export interface MenuItem {
    label?: string
    icon?: string
    danger?: boolean
    checked?: boolean
    color?: string
    sep?: boolean
    heading?: string
    /** Stay open after the action (toggles such as categories). */
    keepOpen?: boolean
    action?: () => void
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from './Icon.svelte'
  import { onBack } from '../lib/back'

  interface Props {
    x: number
    y: number
    /** A function is re-evaluated reactively, so checkmarks follow the state. */
    items: MenuItem[] | (() => MenuItem[])
    /** Shown at the top of the bottom sheet on phones. */
    title?: string
    onclose: () => void
  }
  let { x, y, items, title, onclose }: Props = $props()
  let el: HTMLDivElement | undefined = $state()
  let pos = $state({ left: 0, top: 0 })
  // Items without leading, trailing or doubled separators.
  const list = $derived.by(() => {
    const out: MenuItem[] = []
    for (const it of typeof items === 'function' ? items() : items) {
      if (it.sep && (!out.length || out[out.length - 1].sep)) continue
      out.push(it)
    }
    if (out[out.length - 1]?.sep) out.pop()
    return out
  })
  // Phones (portrait, or landscape with little height): a bottom sheet is
  // easier to reach than a menu at the finger.
  const sheet = matchMedia('(max-width: 600px), (pointer: coarse) and (max-height: 500px)').matches

  $effect(() => {
    if (!el || sheet) return
    const r = el.getBoundingClientRect()
    pos = {
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    }
  })

  onMount(() => onBack(() => onclose()))
  // A touch long-press can open the menu before the system's own long-press
  // contextmenu arrives (on the backdrop): don't let that close it again.
  const openedAt = performance.now()
  // Likewise, lifting the finger that long-pressed can "tap" whatever is now
  // under it. Only clicks from a press that starts after opening count
  // (keyboard clicks, detail 0, always do).
  let fresh = true
  const stale = (e: MouseEvent) => fresh && e.detail > 0
</script>

<svelte:window
  onpointerdowncapture={() => (fresh = false)}
  onkeydown={(e) => e.key === 'Escape' && onclose()}
  onblur={onclose}
/>
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="backdrop" class:dim={sheet} onclick={(e) => { if (!stale(e)) onclose() }} oncontextmenu={(e) => { e.preventDefault(); if (performance.now() - openedAt > 800) onclose() }}></div>
<div class="popover menu" class:sheet bind:this={el} style:left="{pos.left}px" style:top="{pos.top}px" role="menu">
  {#if sheet}
    <div class="grip"></div>
    {#if title}<div class="sheet-title">{title}</div>{/if}
  {/if}
  {#each list as it}
    {#if it.sep}
      <div class="menu-sep"></div>
    {:else if it.heading}
      <div class="menu-label">{it.heading}</div>
    {:else}
      <button class="menu-item" class:danger={it.danger} role={it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={it.checked}
        onclick={(e) => { if (stale(e)) return; it.action?.(); if (!it.keepOpen) onclose() }}>
        {#if it.color}
          <span class="dot" style:background={it.color}></span>
        {:else if it.icon}
          <Icon name={it.icon} size={15} />
        {/if}
        <span class="lbl">{it.label}</span>
        {#if it.checked}<span class="chk"><Icon name="check" size={14} /></span>{/if}
      </button>
    {/if}
  {/each}
</div>

<style>
  .backdrop { position: fixed; inset: 0; z-index: 99; }
  .backdrop.dim { background: rgb(0 0 0 / 0.25); }
  .menu { max-height: calc(100vh - 16px); overflow-y: auto; }
  .lbl { flex: 1; overflow: hidden; text-overflow: ellipsis; }
  .dot { width: 12px; height: 12px; border-radius: 50%; flex: none; }
  .chk { color: var(--accent-ink); display: flex; }
  .grip { width: 36px; height: 4px; border-radius: 2px; background: var(--border); margin: 2px auto 8px; }
  .sheet-title {
    font-weight: 600; padding: 2px 12px 8px; margin-bottom: 4px; border-bottom: 1px solid var(--border);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
</style>
