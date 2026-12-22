<script lang="ts">
  import { app, type Theme } from '../lib/state.svelte'
  import Icon from './Icon.svelte'
  /** compact: one button that cycles the themes (narrow toolbars). */
  let { compact = false }: { compact?: boolean } = $props()
  const themes: { id: Theme; icon: string; label: string }[] = [
    { id: 'light', icon: 'sun', label: 'Light' },
    { id: 'sepia', icon: 'coffee', label: 'Sepia' },
    { id: 'dark', icon: 'moon', label: 'Dark' },
  ]
  const cur = $derived(themes.find((t) => t.id === app.settings.theme) ?? themes[0])
  function cycle() {
    const i = themes.indexOf(cur)
    app.settings.theme = themes[(i + 1) % themes.length].id
  }
</script>

{#if compact}
  <button class="icon-btn" title="{cur.label} theme (tap to change)" aria-label="Theme: {cur.label}" onclick={cycle}>
    <Icon name={cur.icon} size={17} />
  </button>
{:else}
  <div class="seg" role="radiogroup" aria-label="Theme">
    {#each themes as t}
      <button class:on={app.settings.theme === t.id} title="{t.label} theme"
        role="radio" aria-checked={app.settings.theme === t.id}
        onclick={() => (app.settings.theme = t.id)}>
        <Icon name={t.icon} size={15} />
      </button>
    {/each}
  </div>
{/if}
