// Freehand ink helpers. Points are flat [x0,y0,x1,y1,…] normalized to the page (0..1).

/** Smooth SVG path through the points, scaled to a W×H coordinate space. */
export function inkPath(points: number[], W: number, H: number): string {
  const n = points.length / 2
  if (n === 0) return ''
  const X = (i: number) => (points[i * 2] * W).toFixed(2)
  const Y = (i: number) => (points[i * 2 + 1] * H).toFixed(2)
  if (n === 1) return `M${X(0)} ${Y(0)}l0.01 0` // a dot
  let d = `M${X(0)} ${Y(0)}`
  for (let i = 1; i < n - 1; i++) {
    const mx = ((points[i * 2] + points[i * 2 + 2]) / 2) * W
    const my = ((points[i * 2 + 1] + points[i * 2 + 3]) / 2) * H
    d += `Q${X(i)} ${Y(i)} ${mx.toFixed(2)} ${my.toFixed(2)}`
  }
  return d + `L${X(n - 1)} ${Y(n - 1)}`
}

/** Distance from (x,y) to the polyline, in page-width units (aspect = page h / w). */
export function distanceToStroke(x: number, y: number, points: number[], aspect: number): number {
  let best = Infinity
  const py = y * aspect
  for (let i = 0; i < points.length / 2; i++) {
    const ax = points[i * 2], ay = points[i * 2 + 1] * aspect
    const bx = points[i * 2 + 2] ?? ax, by = (points[i * 2 + 3] ?? points[i * 2 + 1]) * aspect
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (py - ay) * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(x - (ax + t * dx), py - (ay + t * dy)))
  }
  return best
}

/** Drop points closer than `min` to the previous one (keeps files small). */
export function simplify(points: number[], min = 0.0015): number[] {
  if (points.length <= 4) return points
  const out = [points[0], points[1]]
  for (let i = 2; i < points.length; i += 2) {
    const lx = out[out.length - 2], ly = out[out.length - 1]
    if (Math.hypot(points[i] - lx, points[i + 1] - ly) >= min || i === points.length - 2) out.push(points[i], points[i + 1])
  }
  return out.map((v) => Math.round(v * 100000) / 100000)
}

export const PEN_COLORS = ['#2b2b2b', '#d64545', '#2f6fd6', '#3a9a4a', '#e08a1e', '#8a5cd6']
export const PEN_WIDTHS = [1.5, 2.5, 4.5]
export const MARKER_WIDTHS = [9, 14, 22]

export type Tool = 'select' | 'pen' | 'marker' | 'eraser'
