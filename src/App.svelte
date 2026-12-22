<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './lib/state.svelte'
  import Library from './components/Library.svelte'
  import Reader from './components/Reader.svelte'
  import Dialog from './components/Dialog.svelte'

  onMount(() => { app.load() })
</script>

{#if app.openBook}
  {#key app.openBook.id}
    <Reader book={app.openBook} />
  {/key}
{:else if app.ready}
  <Library />
{/if}

<Dialog />
