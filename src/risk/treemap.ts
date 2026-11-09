export interface TreeItem { key: string; value: number }
export interface TreeRect<T extends TreeItem = TreeItem> { item: T; x: number; y: number; w: number; h: number }

/** Squarified treemap (Bruls, Huizing, van Wijk): lays items out in a w x h box with areas proportional to value and aspect ratios near 1. */
export function squarify<T extends TreeItem>(items: T[], w: number, h: number): TreeRect<T>[] {
  const data = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value)
  const total = data.reduce((s, i) => s + i.value, 0)
  if (!data.length || total <= 0 || w <= 0 || h <= 0) return []
  const scale = (w * h) / total
  const out: TreeRect<T>[] = []
  let x = 0, y = 0, rw = w, rh = h
  let row: T[] = []
  const worst = (r: T[], side: number): number => {
    const s = r.reduce((a, i) => a + i.value * scale, 0)
    const max = Math.max(...r.map((i) => i.value * scale))
    const min = Math.min(...r.map((i) => i.value * scale))
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min))
  }
  const place = (r: T[]) => {
    const area = r.reduce((a, i) => a + i.value * scale, 0)
    if (rw >= rh) {
      const cw = area / rh
      let cy = y
      for (const i of r) { const ih = (i.value * scale) / cw; out.push({ item: i, x, y: cy, w: cw, h: ih }); cy += ih }
      x += cw; rw -= cw
    } else {
      const ch = area / rw
      let cx = x
      for (const i of r) { const iw = (i.value * scale) / ch; out.push({ item: i, x: cx, y, w: iw, h: ch }); cx += iw }
      y += ch; rh -= ch
    }
  }
  for (const it of data) {
    const side = Math.min(rw, rh)
    if (row.length === 0 || worst([...row, it], side) <= worst(row, side)) row.push(it)
    else { place(row); row = [it] }
  }
  if (row.length) place(row)
  return out
}
