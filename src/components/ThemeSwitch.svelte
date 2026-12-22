<script lang="ts">
  import { app, type Theme } from '../lib/state.svelte'
  import Icon from './Icon.svelte'
  const themes: { id: Theme; icon: string; label: string }[] = [
    { id: 'light', icon: 'sun', label: 'Light' },
    { id: 'sepia', icon: 'coffee', label: 'Sepia' },
    { id: 'dark', icon: 'moon', label: 'Dark' },
  ]
</script>

<div class="seg" role="radiogroup" aria-label="Theme">
  {#each themes as t}
    <button class:on={app.settings.theme === t.id} title="{t.label} theme"
      role="radio" aria-checked={app.settings.theme === t.id}
      onclick={() => (app.settings.theme = t.id)}>
      <Icon name={t.icon} size={15} />
    </button>
  {/each}
</div>
