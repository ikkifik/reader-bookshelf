// Helpers around foliate-js (EPUB, MOBI/AZW3, FB2, CBZ).
// @ts-ignore - plain JS module
import { makeBook } from 'foliate-js/view.js'
import type { OutlineItem } from './pdf'

export { makeBook }

export const langStr = (x: unknown): string => {
  if (!x) return ''
  if (typeof x === 'string') return x
  if (typeof x === 'object') {
    const v = Object.values(x as Record<string, unknown>)[0]
    return typeof v === 'string' ? v : ''
  }
  return ''
}

export const contributorStr = (c: unknown): string => {
  const one = (x: any) => (typeof x === 'string' ? x : langStr(x?.name))
  return Array.isArray(c) ? c.map(one).filter(Boolean).join(', ') : one(c)
}

export function foliateOutline(toc: any[] | undefined): OutlineItem[] {
  if (!toc) return []
  return toc.map((t) => ({
    label: (t.label ?? '').trim() || 'Untitled',
    target: t.href,
    children: foliateOutline(t.subitems),
  }))
}
