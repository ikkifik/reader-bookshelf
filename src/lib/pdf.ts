import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export { pdfjs }
export type PDFDoc = pdfjs.PDFDocumentProxy

const base = new URL('pdfjs/', document.baseURI).href

export async function openPdf(data: ArrayBuffer | Uint8Array): Promise<PDFDoc> {
  return pdfjs.getDocument({
    data: data instanceof Uint8Array ? data : new Uint8Array(data),
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
  } as any).promise
}

export interface OutlineItem {
  label: string
  target: unknown // pdf: page index (number); foliate: href string
  children: OutlineItem[]
}

export async function pdfOutline(doc: PDFDoc): Promise<OutlineItem[]> {
  const raw = await doc.getOutline().catch(() => null)
  if (!raw) return []
  const resolve = async (dest: unknown): Promise<number | null> => {
    try {
      const d = typeof dest === 'string' ? await doc.getDestination(dest) : dest
      if (!Array.isArray(d)) return null
      const ref = d[0]
      return typeof ref === 'number' ? ref : await doc.getPageIndex(ref)
    } catch { return null }
  }
  const map = async (items: any[]): Promise<OutlineItem[]> =>
    Promise.all(items.map(async (it) => ({
      label: it.title,
      target: await resolve(it.dest),
      children: it.items?.length ? await map(it.items) : [],
    })))
  return map(raw)
}

/** Render one page into a JPEG blob of the given width (for thumbnails). */
export async function renderPageThumb(doc: PDFDoc, pageNum: number, width: number): Promise<Blob | null> {
  const page = await doc.getPage(pageNum)
  const vp1 = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: width / vp1.width })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, canvas, viewport } as any).promise
  page.cleanup()
  return new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8))
}
