<script lang="ts">
  import { dialog } from '../lib/dialog.svelte'
  let values = $state<Record<string, string>>({})
  let form: HTMLFormElement | undefined = $state()

  $effect(() => {
    const c = dialog.current
    values = Object.fromEntries((c?.fields ?? []).map((f) => [f.key, f.value]))
    if (c && form) queueMicrotask(() => (form?.querySelector('input') ?? form?.querySelector<HTMLElement>('button[type=submit]'))?.focus())
  })
</script>

{#if dialog.current}
  {@const c = dialog.current}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="scrim" onclick={() => dialog.close(null)}></div>
  <form class="dlg" bind:this={form} role="dialog" aria-modal="true" aria-label={c.title}
    onsubmit={(e) => { e.preventDefault(); dialog.close($state.snapshot(values)) }}
    onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); dialog.close(null) } }}>
    <h3>{c.title}</h3>
    {#if c.message}<p>{c.message}</p>{/if}
    {#each c.fields ?? [] as f}
      <label>
        <span>{f.label}</span>
        <input bind:value={values[f.key]} placeholder={f.placeholder ?? ''} />
      </label>
    {/each}
    <div class="row">
      {#if c.cancelLabel !== null}
        <button type="button" class="btn ghost" onclick={() => dialog.close(null)}>{c.cancelLabel ?? 'Cancel'}</button>
      {/if}
      <button type="submit" class="btn" class:danger={c.danger}>{c.okLabel ?? 'OK'}</button>
    </div>
  </form>
{/if}

<style>
  .scrim { position: fixed; inset: 0; z-index: 200; background: rgb(0 0 0 / 0.25); }
  .dlg {
    position: fixed; z-index: 201; left: 50%; top: 22%; transform: translateX(-50%);
    width: min(420px, calc(100vw - 32px)); background: var(--surface); color: var(--text);
    border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow); padding: 18px 20px 16px;
  }
  h3 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
  p { margin: 0 0 14px; color: var(--muted); line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
  label { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; font-size: 12px; color: var(--muted); }
  input { font-size: 14px; }
  .row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
  .btn.danger { background: var(--danger); }
</style>
