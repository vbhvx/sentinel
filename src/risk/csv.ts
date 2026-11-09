import type { RawPosition } from './normalise'

export const MAX_CSV_BYTES = 1_000_000
export const MAX_CSV_ROWS = 20_000

export interface CsvError { line: number; message: string }
export interface CsvResult { rows: RawPosition[]; errors: CsvError[]; columns: Record<string, string> }

const ALIASES: Record<string, string> = {
  symbol: 'symbol', ticker: 'symbol', instrument: 'symbol',
  quantity: 'quantity', qty: 'quantity', shares: 'quantity', units: 'quantity',
  price: 'price', close: 'price', last: 'price',
  currency: 'currency', ccy: 'currency',
  asset_class: 'asset_class', assetclass: 'asset_class', class: 'asset_class',
  sector: 'sector', region: 'region',
}

/** RFC 4180-style splitter: quotes, doubled quotes, CRLF, and quoted newlines. */
export function splitCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((x) => x.trim() !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim() !== '')) rows.push(row)
  return rows
}

/** Parse a positions CSV with a header row. Per-row problems are reported with line numbers; the caller decides whether any error blocks the import. */
export function parsePositionsCsv(text: string): CsvResult {
  if (Buffer.byteLength(text) > MAX_CSV_BYTES) return { rows: [], errors: [{ line: 0, message: `The file is larger than ${MAX_CSV_BYTES / 1_000_000} MB.` }], columns: {} }
  const table = splitCsv(text)
  if (table.length === 0) return { rows: [], errors: [{ line: 0, message: 'The file is empty.' }], columns: {} }
  if (table.length - 1 > MAX_CSV_ROWS) return { rows: [], errors: [{ line: 0, message: `More than ${MAX_CSV_ROWS} rows.` }], columns: {} }
  const header = table[0]!.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'))
  const columns: Record<string, string> = {}
  const idx: Record<string, number> = {}
  header.forEach((h, i) => { const k = ALIASES[h]; if (k && idx[k] === undefined) { idx[k] = i; columns[k] = table[0]![i]!.trim() } })
  const errors: CsvError[] = []
  if (idx.symbol === undefined || idx.quantity === undefined) {
    return { rows: [], errors: [{ line: 1, message: 'The header needs at least a symbol column and a quantity column.' }], columns }
  }
  const rows: RawPosition[] = []
  for (let r = 1; r < table.length; r++) {
    const cells = table[r]!
    const line = r + 1
    const get = (k: string) => (idx[k] === undefined ? '' : (cells[idx[k]!] ?? '').trim())
    const qtyText = get('quantity').replace(/,/g, '')
    const quantity = Number(qtyText)
    if (!get('symbol')) { errors.push({ line, message: 'Missing symbol.' }); continue }
    if (qtyText === '' || !Number.isFinite(quantity)) { errors.push({ line, message: `Quantity "${get('quantity')}" is not a number.` }); continue }
    const priceText = get('price').replace(/,/g, '')
    let price: number | null = null
    if (priceText !== '') {
      price = Number(priceText)
      if (!Number.isFinite(price) || price <= 0) { errors.push({ line, message: `Price "${get('price')}" must be a positive number.` }); continue }
    }
    const p: RawPosition = { symbol: get('symbol'), quantity, price }
    if (get('currency')) p.currency = get('currency')
    if (get('asset_class')) p.asset_class = get('asset_class')
    if (get('sector')) p.sector = get('sector')
    if (get('region')) p.region = get('region')
    rows.push(p)
  }
  return { rows, errors, columns }
}

/** Spreadsheet formula injection guard for anything exported as CSV: a leading = + - @ tab or CR is neutralised. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const toCsv = (header: string[], rows: unknown[][]): string => [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n'
