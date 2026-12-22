<script lang="ts">
  import { HIGHLIGHT_COLORS } from '../lib/state.svelte'
  import Icon from './Icon.svelte'

  interface Props {
    rect: DOMRect
    mode: 'new' | 'edit'
    color?: string
    note?: string
    oncolor: (c: string) => void
    oncopy: () => void
    ondelete?: () => void
    onnote?: (note: string) => void
    onclose: () => void
  }
  let { rect, mode, color, note = '', oncolor, oncopy, ondelete, onnote, onclose }: Props = $props()

  let el: HTMLDivElement | undefined = $state()
  let editing = $state(false)
  let draft = $state(note)
  let pos = $state({ left: -9999, top: -9999 })

  $effect(() => {
    editing // re-measure when the note editor opens
    if (!el) return
    const w = el.offsetWidth, h = el.offsetHeight
    let top: number
    if (matchMedia('(hover: none)').matches) {
      // Touch: the system's Copy/Share bar sits above the selection and its
      // handles hang below it, so go below the handles (or above if no room).
      top = rect.bottom + 40
      if (top + h > innerHeight - 8) top = rect.top - h - 64
    } else {
      top = rect.top - h - 10
      if (top < 8) top = rect.bottom + 10
    }
    const left = Math.max(8, Math.min(innerWidth - w - 8, rect.left + rect.width / 2 - w / 2))
    pos = { left, top: Math.min(top, innerHeight - h - 8) }
  })
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<div class="popover hp" bind:this={el} style:left="{pos.left}px" style:top="{pos.top}px"
  onpointerdown={(e) => e.stopPropagation()} role="dialog" aria-label="Highlight">
  <div class="colors">
    {#each HIGHLIGHT_COLORS as c}
      <button class="sw" class:on={color === c.value} style:background={c.value} title={c.name}
        aria-label="{c.name} highlight" onclick={() => oncolor(c.value)}></button>
    {/each}
  </div>
  <div class="actions">
    <button class="icon-btn" title="Copy text" onclick={oncopy}><Icon name="copy" size={15} /></button>
    {#if mode === 'edit'}
      <button class="icon-btn" class:on={editing || !!note} title="Note" onclick={() => (editing = !editing)}><Icon name="note" size={15} /></button>
      <button class="icon-btn" title="Delete highlight" onclick={ondelete}><Icon name="trash" size={15} /></button>
    {/if}
  </div>
  {#if editing}
    <div class="note">
      <!-- svelte-ignore a11y_autofocus -->
      <textarea rows="3" placeholder="Add a note…" bind:value={draft} autofocus
        onkeydown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { onnote?.(draft); editing = false } }}></textarea>
      <div class="note-actions">
        <button class="btn ghost sm" onclick={() => { editing = false; draft = note }}>Cancel</button>
        <button class="btn sm" onclick={() => { onnote?.(draft); editing = false }}>Save</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .hp { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 6px; min-width: 0; max-width: 340px; }
  .colors { display: flex; gap: 5px; padding: 0 2px; }
  .sw { width: 20px; height: 20px; border-radius: 50%; border: 2px solid transparent; transition: transform 0.1s; }
  .sw:hover { transform: scale(1.15); }
  .sw.on { border-color: var(--text); }
  .actions { display: flex; border-left: 1px solid var(--border); padding-left: 4px; margin-left: 2px; }
  .note { flex-basis: 100%; display: flex; flex-direction: column; gap: 6px; padding-top: 4px; }
  textarea { width: 100%; resize: vertical; font-size: 13px; }
  .note-actions { display: flex; justify-content: flex-end; gap: 6px; }
  .btn.sm { height: 26px; padding: 0 10px; font-size: 12px; }
  @media (hover: none) { .sw:hover { transform: none; } }
  @media (pointer: coarse) {
    .hp { max-width: calc(100vw - 16px); padding: 8px; gap: 6px; justify-content: center; }
    .colors { gap: 8px; flex-wrap: wrap; justify-content: center; }
    .sw { width: 32px; height: 32px; border-width: 3px; }
    textarea { font-size: 16px; }
    .btn.sm { height: 38px; padding: 0 16px; font-size: 14px; }
  }
</style>
