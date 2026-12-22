<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte'
  import { openPdf, pdfjs, pdfOutline, renderPageThumb, type PDFDoc } from '../lib/pdf'
  import type { Annotation, InkAnchor, Position } from '../lib/db'
  import { distanceToStroke, inkPath, simplify, type Tool } from '../lib/ink'
  import type { ReadyInfo, RelocateInfo, SelectionInfo } from '../lib/viewer'
  import { isTouchUI } from '../lib/platform'

  export type Zoom = 'fit-width' | 'fit-page' | number

  interface Props {
    file: File
    initial?: Position
    annotations: Annotation[]
    zoom: Zoom
    dim: boolean
    onready: (info: ReadyInfo) => void
    onrelocate: (info: RelocateInfo) => void
    onselect: (info: SelectionInfo | null) => void
    onannotationclick: (id: string, rect: DOMRect) => void
    onscale?: (scale: number) => void
    /** Pinch-to-zoom asks the parent for a new zoom. */
    onzoom?: (zoom: number) => void
    onerror: (msg: string) => void
    tool: Tool
    pen: { color: string; width: number; marker: boolean }
    oninkadd: (anchor: InkAnchor, color: string) => void
    onerase: (ids: string[]) => void
  }
  let { file, initial, annotations, zoom, dim, onready, onrelocate, onselect, onannotationclick, onscale, onzoom, onerror, tool, pen, oninkadd, onerase }: Props = $props()

  interface PageState { num: number; w: number; h: number; state: 'idle' | 'busy' | 'done'; task?: any; textLayer?: any }

  const GAP = 14
  let doc: PDFDoc | null = null
  let container: HTMLDivElement
  let pages = $state<PageState[]>([])
  let scale = $state(1)
  let current = 1
  let gen = 0
  const els: HTMLDivElement[] = $state([])
  const visible = new Set<number>()
  let io: IntersectionObserver | null = null
  // Side padding: narrow on phones so the page gets the width.
  let padX = $state(24)
  // Canvas size cap: phones run out of memory on big canvases when zoomed in.
  const MAX_CANVAS_PIXELS = isTouchUI ? 6e6 : 16e6

  // ---------- pinch to zoom (touch) ----------
  // While the fingers move, the whole view is scaled with a CSS transform
  // (cheap); on release the pages are re-rendered once at the new zoom and the
  // point that was under the fingers is scrolled back under them.
  type Focus = { n: number; fx: number; fy: number; vx: number; vy: number }
  let pinch: { d0: number; x0: number; y0: number; x: number; y: number; k: number; ox: number; oy: number; at: Omit<Focus, 'vx' | 'vy'> | null } | null = null
  let focus: Focus | null = null
  let pinched = false // this gesture became a pinch: its release is not a tap

  function fingers(t: TouchList) {
    const a = t[0], b = t[1]
    return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
  }

  /** The page under a point, and where on it (0..1). */
  function pageAt(cx: number, cy: number) {
    if (!els.length) return null
    const cr = container.getBoundingClientRect()
    const y = container.scrollTop + cy - cr.top
    let lo = 0, hi = els.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (els[mid].offsetTop <= y) lo = mid
      else hi = mid - 1
    }
    const r = els[lo].getBoundingClientRect()
    return { n: lo + 1, fx: (cx - r.left) / r.width, fy: (cy - r.top) / r.height }
  }

  function onTouchStart(e: TouchEvent) {
    if (e.touches.length !== 2 || tool !== 'select' || !onzoom) return
    const f = fingers(e.touches)
    if (f.d < 10) return
    pinched = true
    const cr = container.getBoundingClientRect()
    pinch = { d0: f.d, x0: f.x, y0: f.y, x: f.x, y: f.y, k: 1, ox: f.x - cr.left, oy: f.y - cr.top, at: pageAt(f.x, f.y) }
  }

  function onTouchMove(e: TouchEvent) {
    if (!pinch || e.touches.length !== 2) return
    e.preventDefault() // no two-finger scrolling while pinching
    const f = fingers(e.touches)
    pinch.k = Math.max(0.3, Math.min(5, (scale * f.d) / pinch.d0)) / scale
    pinch.x = f.x
    pinch.y = f.y
    container.style.transformOrigin = `${pinch.ox}px ${pinch.oy}px`
    container.style.transform = `translate(${f.x - pinch.x0}px, ${f.y - pinch.y0}px) scale(${pinch.k})`
  }

  function onTouchEnd(e: TouchEvent) {
    if (!pinch || e.touches.length >= 2) return
    const p = pinch
    pinch = null
    container.style.transform = ''
    container.style.transformOrigin = ''
    const z = Math.round(scale * p.k * 100) / 100
    if (Math.abs(z - scale) < 0.01) return
    const cr = container.getBoundingClientRect()
    focus = p.at ? { ...p.at, vx: p.x - cr.left, vy: p.y - cr.top } : null
    onzoom?.(z)
  }
  let ro: ResizeObserver | null = null

  const highlightsByPage = $derived.by(() => {
    const m: Record<number, Annotation[]> = {}
    for (const a of annotations) {
      if (a.type !== 'highlight' || a.anchor.kind !== 'pdf') continue
      ;(m[a.anchor.page] ??= []).push(a)
    }
    return m
  })

  const inkByPage = $derived.by(() => {
    const m: Record<number, Annotation[]> = {}
    for (const a of annotations) {
      if (a.type !== 'ink' || a.anchor.kind !== 'ink') continue
      ;(m[a.anchor.page] ??= []).push(a)
    }
    return m
  })

  // ---------- drawing ----------
  let live = $state<{ page: number; points: number[]; color: string; width: number; marker: boolean } | null>(null)
  let drawRect: DOMRect | null = null
  let erased = new Set<string>()

  function pagePoint(e: PointerEvent) {
    const r = drawRect!
    return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]
  }

  function inkDown(e: PointerEvent, page: number) {
    if (tool === 'select' || (e.pointerType === 'mouse' && e.button !== 0)) return
    e.preventDefault()
    e.stopPropagation()
    const svg = e.currentTarget as SVGSVGElement
    svg.setPointerCapture(e.pointerId)
    drawRect = svg.getBoundingClientRect()
    if (tool === 'eraser') {
      erased = new Set()
      eraseAt(e, page)
    } else {
      live = { page, points: pagePoint(e), color: pen.color, width: pen.width, marker: pen.marker }
    }
  }

  function inkMove(e: PointerEvent, page: number) {
    if (!drawRect) return
    if (tool === 'eraser') return eraseAt(e, page)
    if (!live) return
    // coalesced events give smoother lines with pens and fast mice
    const evs = (e as any).getCoalescedEvents?.() ?? [e]
    for (const ev of evs.length ? evs : [e]) live.points.push(...pagePoint(ev))
  }

  function inkUp() {
    if (live && live.points.length >= 2) {
      oninkadd({ kind: 'ink', page: live.page, points: simplify(live.points), width: live.width, marker: live.marker || undefined }, live.color)
    }
    if (erased.size) onerase([...erased])
    live = null
    drawRect = null
    erased = new Set()
    erasedPreview = new Set()
  }

  function eraseAt(e: PointerEvent, page: number) {
    const [x, y] = pagePoint(e)
    const p = pages[page - 1]
    const aspect = p.h / p.w
    const tol = 7 / drawRect!.width // ~7px finger/mouse tolerance
    for (const a of inkByPage[page] ?? []) {
      if (erased.has(a.id) || a.anchor.kind !== 'ink') continue
      if (distanceToStroke(x, y, a.anchor.points, aspect) < a.anchor.width / 2000 + tol) erased.add(a.id)
    }
    erasedPreview = new Set(erased)
  }
  let erasedPreview = $state(new Set<string>())

  // On dimmed (inverted) pages, near-black ink would vanish: show it light instead.
  function shown(color: string) {
    if (!dim) return color
    const n = parseInt(color.slice(1), 16)
    const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
    return lum < 0.3 ? '#e4e1da' : color
  }

  onMount(async () => {
    try {
      doc = await openPdf(await file.arrayBuffer())
    } catch (e: any) {
      onerror(e?.name === 'PasswordException' ? 'This PDF is password protected.' : 'Could not open this PDF.')
      return
    }
    const first = (await doc.getPage(1)).getViewport({ scale: 1 })
    pages = Array.from({ length: doc.numPages }, (_, i) => ({ num: i + 1, w: first.width, h: first.height, state: 'idle' }))
    scale = computeScale()
    onscale?.(scale)
    await tick()

    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const n = Number((e.target as HTMLElement).dataset.page)
        if (e.isIntersecting) { visible.add(n); renderPage(n) }
        else { visible.delete(n); releasePage(n) }
      }
    }, { root: container, rootMargin: '120% 0px' })
    els.forEach((el) => el && io!.observe(el))

    ro = new ResizeObserver(() => { if (typeof zoom === 'string') applyScale(computeScale()) })
    ro.observe(container)

    // Not as Svelte attributes: those make touch listeners passive, and the
    // pinch has to cancel two-finger scrolling.
    container.addEventListener('touchstart', onTouchStart, { passive: true })
    container.addEventListener('touchmove', onTouchMove, { passive: false })
    container.addEventListener('touchend', onTouchEnd)
    container.addEventListener('touchcancel', onTouchEnd)

    if (initial?.kind === 'pdf') scrollToPage(initial.page, initial.offset ?? 0)
    else report()

    onready({
      outline: await pdfOutline(doc),
      pageCount: doc.numPages,
      renderThumb: (n, w) => renderPageThumb(doc!, n, w),
    })
    loadRealSizes()
  })

  onDestroy(() => {
    clearTimeout(settle)
    io?.disconnect()
    ro?.disconnect()
    doc?.loadingTask.destroy()
  })

  // Pages may have different sizes; fetch them in the background.
  async function loadRealSizes() {
    const myDoc = doc
    for (let i = 2; myDoc && i <= myDoc.numPages; i++) {
      const vp = (await myDoc.getPage(i)).getViewport({ scale: 1 })
      if (myDoc !== doc) return
      const p = pages[i - 1]
      if (Math.abs(p.w - vp.width) > 0.5 || Math.abs(p.h - vp.height) > 0.5) {
        const keep = currentOffset()
        p.w = vp.width; p.h = vp.height
        await tick()
        scrollToPage(keep.page, keep.offset, false)
      }
    }
  }

  function computeScale() {
    const p = pages[current - 1] ?? pages[0]
    if (!p || !container) return 1
    padX = container.clientWidth < 600 ? 8 : 24
    const cw = container.clientWidth - 2 * padX
    if (zoom === 'fit-width') return Math.max(0.25, cw / p.w)
    if (zoom === 'fit-page') return Math.max(0.25, Math.min(cw / p.w, (container.clientHeight - 2 * GAP) / p.h))
    return zoom
  }

  $effect(() => {
    zoom // track
    if (pages.length) applyScale(computeScale())
  })

  async function applyScale(s: number) {
    const f = focus
    focus = null
    if (Math.abs(s - scale) < 0.001) return
    const keep = currentOffset()
    scale = s
    onscale?.(s)
    gen++
    for (const p of pages) if (p.state !== 'idle') releasePage(p.num)
    await tick()
    const el = f && els[f.n - 1]
    if (f && el) {
      // pinch: keep the point under the fingers where it was
      container.scrollTop = el.offsetTop + f.fy * el.offsetHeight - f.vy
      container.scrollLeft = el.offsetLeft + f.fx * el.offsetWidth - f.vx
    } else scrollToPage(keep.page, keep.offset, false)
    for (const n of visible) renderPage(n)
  }

  async function renderPage(n: number) {
    const p = pages[n - 1]
    const el = els[n - 1]
    if (!doc || !p || !el || p.state !== 'idle') return
    p.state = 'busy'
    const myGen = gen
    try {
      const page = await doc.getPage(n)
      if (myGen !== gen || p.state !== 'busy') return
      const viewport = page.getViewport({ scale })
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)))
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      const ctx = canvas.getContext('2d')!
      p.task = page.render({
        canvasContext: ctx, canvas, viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      } as any)
      await p.task.promise
      if (myGen !== gen || p.state !== 'busy') return
      const cw = el.querySelector('.canvas-wrap')!
      cw.replaceChildren(canvas)

      const tl = document.createElement('div')
      tl.className = 'textLayer'
      const textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport })
      p.textLayer = textLayer
      await textLayer.render()
      if (myGen !== gen || p.state !== 'busy') return
      const end = document.createElement('div')
      end.className = 'endOfContent'
      tl.append(end)
      el.querySelector('.text-wrap')!.replaceChildren(tl)
      p.state = 'done'
    } catch (e: any) {
      if (e?.name !== 'RenderingCancelledException' && e?.name !== 'AbortException') console.warn(e)
      if (p.state === 'busy') p.state = 'idle'
    }
  }

  function releasePage(n: number) {
    const p = pages[n - 1]
    const el = els[n - 1]
    if (!p) return
    p.task?.cancel?.()
    p.textLayer?.cancel?.()
    p.task = p.textLayer = undefined
    p.state = 'idle'
    if (el && !el.querySelector('.textLayer.selecting')) {
      el.querySelector('.canvas-wrap')?.replaceChildren()
      el.querySelector('.text-wrap')?.replaceChildren()
    }
  }

  // ---------- navigation & position ----------
  function pageAtScroll(): number {
    const target = container.scrollTop + container.clientHeight * 0.35
    let lo = 0, hi = els.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (els[mid].offsetTop <= target) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }

  function currentOffset() {
    if (!container || !els.length) return { page: current, offset: 0 }
    const page = pageAtScroll()
    const el = els[page - 1]
    const offset = Math.max(0, Math.min(1, (container.scrollTop - el.offsetTop + GAP) / el.offsetHeight))
    return { page, offset }
  }

  function scrollToPage(page: number, offset = 0, emit = true) {
    const el = els[Math.max(0, Math.min(els.length - 1, page - 1))]
    if (!el) return
    container.scrollTop = el.offsetTop - GAP + offset * el.offsetHeight
    if (emit) report()
  }

  let raf = 0
  function onScroll() {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(report)
  }

  function report() {
    if (!pages.length) return
    const { page, offset } = currentOffset()
    current = page
    const total = pages.length
    onrelocate({
      position: { kind: 'pdf', page, offset },
      progress: total > 1 ? (page - 1 + offset) / (total - 1) : 1,
      page,
      label: `Page ${page}`,
      sortKey: page,
      contains: (a) => (a.kind === 'pdf' ? a.page === page : false),
    })
  }

  export function goTo(target: unknown) {
    if (typeof target === 'number') scrollToPage(target + 1) // outline: 0-based page index
    else if (target && typeof target === 'object') {
      const t = target as any
      if (t.kind === 'pdf') {
        if ('rects' in t && t.rects?.length) {
          const el = els[t.page - 1]
          const y = t.rects[0][1]
          scrollToPage(t.page, Math.max(0, y - 80 / (el?.offsetHeight || 1)))
        } else scrollToPage(t.page, t.offset ?? 0)
      }
    }
  }
  export function goToPage(n: number) { scrollToPage(n) }
  export function next() { scrollToPage(current + 1) }
  export function prev() {
    const { offset } = currentOffset()
    scrollToPage(offset > 0.05 ? current : current - 1)
  }
  export function clearSelection() { window.getSelection()?.removeAllRanges() }

  // ---------- selection & highlight hit-testing ----------
  let downAt: { x: number; y: number } | null = null
  let pointer = 'mouse'
  let settle: ReturnType<typeof setTimeout> | undefined

  // Touch/pen: a long-press selection (and dragging its handles) ends in
  // pointercancel, not pointerup, so watch the selection itself.
  function onSelectionChange() {
    if (pointer === 'mouse' || tool !== 'select') return
    clearTimeout(settle)
    settle = setTimeout(() => {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.rangeCount && container?.contains(sel.anchorNode)) handleSelection(sel)
    }, 350)
  }

  function onPointerDown(e: PointerEvent) {
    pointer = e.pointerType
    if (e.isPrimary) pinched = false
    if (tool !== 'select') return
    downAt = { x: e.clientX, y: e.clientY }
    const tl = (e.target as HTMLElement).closest('.textLayer')
    tl?.classList.add('selecting')
  }

  function onPointerUp(e: PointerEvent) {
    container.querySelectorAll('.textLayer.selecting').forEach((t) => t.classList.remove('selecting'))
    const start = downAt
    downAt = null
    if (!start) return
    setTimeout(() => {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed && sel.rangeCount && container.contains(sel.anchorNode)) {
        handleSelection(sel)
        return
      }
      onselect(null)
      if (!pinched && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) hitTest(e)
    }, 0)
  }

  function hitTest(e: PointerEvent) {
    const pageEl = (e.target as HTMLElement).closest<HTMLElement>('.page')
    if (!pageEl) return
    const n = Number(pageEl.dataset.page)
    const r = pageEl.getBoundingClientRect()
    const x = (e.clientX - r.left) / r.width
    const y = (e.clientY - r.top) / r.height
    for (const a of highlightsByPage[n] ?? []) {
      if (a.anchor.kind !== 'pdf' || !('rects' in a.anchor)) continue
      for (const [rx, ry, rw, rh] of a.anchor.rects) {
        if (x >= rx && x <= rx + rw && y >= ry && y <= ry + rh) {
          const hl = pageEl.querySelector<HTMLElement>(`[data-ann="${a.id}"]`)
          onannotationclick(a.id, hl?.getBoundingClientRect() ?? new DOMRect(e.clientX, e.clientY, 0, 0))
          return
        }
      }
    }
  }

  function handleSelection(sel: Selection) {
    const range = sel.getRangeAt(0)
    const text = sel.toString().replace(/\s+/g, ' ').trim()
    if (!text) return onselect(null)
    const startPage = (range.startContainer.parentElement ?? (range.startContainer as HTMLElement))
      .closest<HTMLElement>('.page')
    if (!startPage) return onselect(null)
    const n = Number(startPage.dataset.page)
    const pr = startPage.getBoundingClientRect()
    const rects = [...range.getClientRects()]
      .filter((r) => r.width > 1 && r.height > 1 && r.height < pr.height * 0.2)
      .filter((r) => r.top >= pr.top - 2 && r.bottom <= pr.bottom + 2 && r.left >= pr.left - 2 && r.right <= pr.right + 2)
    const merged = mergeRects(rects)
    if (!merged.length) return onselect(null)
    const norm = merged.map((r) => [
      (r.left - pr.left) / pr.width, (r.top - pr.top) / pr.height,
      r.width / pr.width, r.height / pr.height,
    ] as [number, number, number, number])
    const box = merged.reduce((acc, r) => {
      acc.l = Math.min(acc.l, r.left); acc.t = Math.min(acc.t, r.top)
      acc.r = Math.max(acc.r, r.right); acc.b = Math.max(acc.b, r.bottom)
      return acc
    }, { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity })
    onselect({
      text,
      anchor: { kind: 'pdf', page: n, rects: norm },
      label: `Page ${n}`,
      sortKey: n + norm[0][1] / 2,
      rect: new DOMRect(box.l, box.t, box.r - box.l, box.b - box.t),
    })
  }

  // Merge the many small per-span rects pdf.js produces into one rect per line.
  function mergeRects(rects: DOMRect[]) {
    const sorted = rects.map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }))
      .sort((a, b) => a.top - b.top || a.left - b.left)
    const lines: typeof sorted = []
    for (const r of sorted) {
      const h = r.bottom - r.top
      const line = lines.find((l) => {
        const lh = l.bottom - l.top
        const overlap = Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top)
        return overlap > Math.min(h, lh) * 0.5 && r.left <= l.right + h * 1.5 && r.right >= l.left - h * 1.5
      })
      if (line) {
        line.left = Math.min(line.left, r.left); line.right = Math.max(line.right, r.right)
        line.top = Math.min(line.top, r.top); line.bottom = Math.max(line.bottom, r.bottom)
      } else lines.push({ ...r })
    }
    return lines.map((l) => ({ left: l.left, top: l.top, width: l.right - l.left, height: l.bottom - l.top, right: l.right, bottom: l.bottom }))
  }
</script>

<svelte:window onpointerup={onPointerUp} />
<svelte:document onselectionchange={onSelectionChange} />

<div class="pdf" class:dim bind:this={container} style:padding-left="{padX}px" style:padding-right="{padX}px" onscroll={onScroll} onpointerdown={onPointerDown} role="document">
  {#each pages as p (p.num)}
    <div class="page" data-page={p.num} bind:this={els[p.num - 1]}
      style:width="{Math.floor(p.w * scale)}px" style:height="{Math.floor(p.h * scale)}px"
      style:--total-scale-factor={scale}>
      <div class="canvas-wrap"></div>
      <div class="hl-layer">
        {#each highlightsByPage[p.num] ?? [] as a (a.id)}
          {#if a.anchor.kind === 'pdf' && 'rects' in a.anchor}
            {#each a.anchor.rects as r, i}
              <div class="hl" class:note={a.note && i === 0} data-ann={i === 0 ? a.id : undefined}
                style:left="{r[0] * 100}%" style:top="{r[1] * 100}%"
                style:width="{r[2] * 100}%" style:height="{r[3] * 100}%"
                style:--c={a.color}></div>
            {/each}
          {/if}
        {/each}
      </div>
      <div class="text-wrap"></div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <svg class="ink-layer" class:active={tool !== 'select'} class:erasing={tool === 'eraser'}
        viewBox="0 0 1000 {(1000 * p.h) / p.w}" preserveAspectRatio="none"
        onpointerdown={(e) => inkDown(e, p.num)} onpointermove={(e) => inkMove(e, p.num)}
        onpointerup={inkUp} onpointercancel={inkUp}>
        {#each inkByPage[p.num] ?? [] as a (a.id)}
          {#if a.anchor.kind === 'ink'}
            <path d={inkPath(a.anchor.points, 1000, (1000 * p.h) / p.w)} stroke={shown(a.color ?? '#2b2b2b')}
              stroke-width={a.anchor.width} class:marker={a.anchor.marker} class:gone={erasedPreview.has(a.id)} />
          {/if}
        {/each}
        {#if live && live.page === p.num}
          <path d={inkPath(live.points, 1000, (1000 * p.h) / p.w)} stroke={shown(live.color)} stroke-width={live.width} class:marker={live.marker} />
        {/if}
      </svg>
      <span class="num">{p.num}</span>
    </div>
  {/each}
</div>

<style>
  .pdf {
    position: absolute; inset: 0; overflow: auto;
    background: var(--reader-bg);
    padding: 14px 24px 40vh; overflow-x: auto;
    touch-action: pan-x pan-y; /* pinches are ours (see onTouchMove) */
    overscroll-behavior: contain;
    display: flex; flex-direction: column; align-items: center;
  }
  .page {
    position: relative; flex: none; margin: 0 auto 14px;
    background: #fff; box-shadow: var(--shadow);
    --scale-round-x: 1px; --scale-round-y: 1px;
  }
  .dim .page { background: #1f1f1f; }
  .canvas-wrap, .text-wrap, .hl-layer { position: absolute; inset: 0; }
  .canvas-wrap :global(canvas) { width: 100%; height: 100%; display: block; }
  .dim .canvas-wrap :global(canvas) { filter: invert(0.88) hue-rotate(180deg) contrast(0.92); }
  .hl-layer { pointer-events: none; }
  .ink-layer { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 3; overflow: visible; }
  .ink-layer.active { pointer-events: all; cursor: crosshair; touch-action: none; }
  .ink-layer.erasing { cursor: cell; }
  .ink-layer path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
  .ink-layer path.marker { opacity: 0.38; mix-blend-mode: multiply; stroke-linecap: butt; }
  .dim .ink-layer path.marker { mix-blend-mode: screen; }
  .ink-layer path.gone { opacity: 0.15; }
  .hl {
    position: absolute; background: var(--c); opacity: 0.42; mix-blend-mode: multiply;
    border-radius: 2px;
  }
  .dim .hl { mix-blend-mode: screen; opacity: 0.38; }
  .hl.note::before {
    content: ''; position: absolute; left: -9px; top: 0; width: 5px; height: 100%;
    background: var(--c); border-radius: 2px;
  }
  .num {
    position: absolute; bottom: 4px; right: 6px; font-size: 10px; color: #999; pointer-events: none;
    opacity: 0; transition: opacity 0.2s;
  }
  .page:hover .num { opacity: 0.8; }

  /* --- pdf.js text layer (subset of pdf_viewer.css) --- */
  .text-wrap :global(.textLayer) {
    position: absolute; text-align: initial; inset: 0; overflow: clip; opacity: 1;
    line-height: 1; text-size-adjust: none; -webkit-text-size-adjust: none; forced-color-adjust: none;
    transform-origin: 0 0; z-index: 0;
    --min-font-size: 1;
    --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
    --min-font-size-inv: calc(1 / var(--min-font-size));
  }
  .text-wrap :global(.textLayer :is(span, br)) {
    color: transparent; position: absolute; white-space: pre; cursor: text;
    transform-origin: 0% 0%; user-select: text; -webkit-user-select: text;
  }
  .text-wrap :global(.textLayer > :not(.markedContent)),
  .text-wrap :global(.textLayer .markedContent span:not(.markedContent)) {
    z-index: 1;
    --font-height: 0;
    font-size: calc(var(--text-scale-factor) * var(--font-height));
    --scale-x: 1;
    --rotate: 0deg;
    transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
  }
  .text-wrap :global(.textLayer .markedContent) { display: contents; }
  .text-wrap :global(.textLayer ::selection) { background: rgb(70 120 200 / 0.3); color: transparent; }
  .text-wrap :global(.textLayer br::selection) { background: transparent; }
  .text-wrap :global(.textLayer .endOfContent) {
    display: block; position: absolute; inset: 100% 0 0; z-index: 0; cursor: default; user-select: none;
  }
  .text-wrap :global(.textLayer.selecting .endOfContent) { top: 0; }
</style>
