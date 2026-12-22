<script lang="ts">
  import { onDestroy } from 'svelte'
  import type { Annotation } from '../lib/db'
  import { inkPath } from '../lib/ink'

  interface Props {
    count: number
    current: number
    size: number // preview width in px
    annotations: Annotation[]
    bookmarkedPages: Set<number>
    render: (page: number, width: number) => Promise<Blob | null>
    onpick: (page: number) => void
    oncontext?: (page: number, e: MouseEvent) => void
  }
  let { count, current, size, annotations, bookmarkedPages, render, onpick, oncontext }: Props = $props()

  // Render once at a resolution good for the largest preview size, so resizing is instant.
  const RENDER_W = Math.round(240 * Math.min(window.devicePixelRatio || 1, 2))

  let urls = $state<Record<number, string>>({})
  let ratios = $state<Record<number, number>>({}) // height / width
  const requested = new Set<number>()
  let queue: number[] = []
  let busy = false
  let scroller: HTMLDivElement
  let destroyed = false

  const byPage = $derived.by(() => {
    const m: Record<number, Annotation[]> = {}
    for (const a of annotations) {
      const page = a.anchor.kind === 'ink' || (a.anchor.kind === 'pdf' && 'rects' in a.anchor) ? (a.anchor as any).page : null
      if (page) (m[page] ??= []).push(a)
    }
    return m
  })

  async function pump() {
    if (busy) return
    busy = true
    while (queue.length && !destroyed) {
      const n = queue.shift()!
      if (urls[n]) continue
      const blob = await render(n, RENDER_W).catch(() => null)
      if (blob && !destroyed) {
        const url = URL.createObjectURL(blob)
        const img = new Image()
        img.onload = () => (ratios[n] = img.naturalHeight / img.naturalWidth)
        img.src = url
        urls[n] = url
      }
    }
    busy = false
  }

  function observe(el: HTMLElement, n: number) {
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !requested.has(n)) {
        requested.add(n)
        queue.unshift(n)
        pump()
      }
    }, { root: scroller, rootMargin: '400px 0px' })
    io.observe(el)
    return { destroy: () => io.disconnect() }
  }

  // keep the current page in view while reading
  $effect(() => {
    const el = scroller?.querySelector<HTMLElement>(`[data-n="${current}"]`)
    if (!el) return
    const r = el.getBoundingClientRect(), s = scroller.getBoundingClientRect()
    if (r.top < s.top || r.bottom > s.bottom) el.scrollIntoView({ block: 'nearest' })
  })

  onDestroy(() => {
    destroyed = true
    Object.values(urls).forEach(URL.revokeObjectURL)
  })

  // Placeholder ratio before a page renders: use the first known ratio, else A4.
  const fallback = $derived(Object.values(ratios)[0] ?? 1.294)
</script>

<div class="thumbs" bind:this={scroller} style:--w="{size}px">
  {#each { length: count } as _, i}
    {@const n = i + 1}
    {@const ratio = ratios[n] ?? fallback}
    <button class="th" class:on={n === current} data-n={n} use:observe={n}
      onclick={() => onpick(n)} oncontextmenu={(e) => { e.preventDefault(); oncontext?.(n, e) }}
      title="Page {n}">
      <div class="img" style:aspect-ratio="1 / {ratio}">
        {#if urls[n]}<img src={urls[n]} alt="Page {n}" draggable="false" />{/if}
        {#if byPage[n]}
          <svg viewBox="0 0 1000 {1000 * ratio}" preserveAspectRatio="none">
            {#each byPage[n] as a (a.id)}
              {#if a.anchor.kind === 'pdf' && 'rects' in a.anchor}
                {#each a.anchor.rects as r}
                  <rect x={r[0] * 1000} y={r[1] * 1000 * ratio} width={r[2] * 1000} height={r[3] * 1000 * ratio} fill={a.color} class="hl" />
                {/each}
              {:else if a.anchor.kind === 'ink'}
                <path d={inkPath(a.anchor.points, 1000, 1000 * ratio)} stroke={a.color} stroke-width={Math.max(a.anchor.width, 4)} class:marker={a.anchor.marker} />
              {/if}
            {/each}
          </svg>
        {/if}
        {#if bookmarkedPages.has(n)}<span class="bm" aria-label="Bookmarked"></span>{/if}
      </div>
      <span class="n">{n}</span>
    </button>
  {/each}
</div>

<style>
  .thumbs {
    height: 100%; overflow-y: auto; padding: 14px 10px 30px;
    display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--w), 1fr));
    justify-items: center; align-content: start; gap: 16px 8px;
  }
  .th { display: flex; flex-direction: column; align-items: center; gap: 5px; padding: 5px; border-radius: 7px; width: calc(var(--w) + 10px); }
  .th:hover { background: var(--hover); }
  .img { position: relative; width: var(--w); background: var(--page-bg); box-shadow: var(--shadow); overflow: hidden; }
  .img img, .img svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  :global([data-theme='dark']) .img img { filter: brightness(0.82); }
  svg .hl { opacity: 0.45; mix-blend-mode: multiply; }
  svg path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
  svg path.marker { opacity: 0.4; mix-blend-mode: multiply; }
  .th.on .img { outline: 3px solid var(--accent); outline-offset: 2px; }
  .bm {
    position: absolute; top: 0; right: 8px; width: 10px; height: 16px; background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
  }
  .n { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .th.on .n { color: var(--accent-ink); font-weight: 600; }
</style>
