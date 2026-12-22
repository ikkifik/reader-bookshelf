import type { Anchor, Annotation, Position } from './db'
import type { OutlineItem } from './pdf'

export interface ReadyInfo {
  outline: OutlineItem[]
  pageCount?: number
  /** Only for fixed-page documents: renders a page thumbnail. */
  renderThumb?: (page: number, width: number) => Promise<Blob | null>
}

export interface RelocateInfo {
  position: Position
  progress: number
  page?: number // 1-based (PDF)
  label: string // human readable location
  sortKey: number
  /** Visible range, used to decide whether a bookmark is "on". */
  contains: (p: Annotation['anchor']) => boolean
}

export interface SelectionInfo {
  text: string
  anchor: Anchor
  label: string
  sortKey: number
  rect: DOMRect // viewport coordinates
}

export interface ViewerApi {
  goTo(target: unknown): void // outline target, Position or Anchor
  next(): void
  prev(): void
  clearSelection(): void
}
