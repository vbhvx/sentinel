import { z } from 'zod'
import { audit } from './audit'
import { one, query, tx } from './db'
import { AppError } from './errors'
import { isId, newId } from './ids'
import { assertCan, assertScope } from './principal'
import type { Principal } from './principal'
import { drainJobs, enqueueCompute } from './queue'
import { dispatchOutbox } from './dispatcher'

export const ASSET_CLASSES = ['Equity', 'Bond', 'Commodity', 'Real Estate', 'Cash', 'Other'] as const

export interface ClassificationRow { id: string; workspace_id: string; symbol: string; asset_class: string; sector: string; region: string; version: number; created_at: Date }

const schema = z.object({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9._-]{1,16}$/, 'A symbol is 1 to 16 letters, digits, dot, dash or underscore.'),
  asset_class: z.enum(ASSET_CLASSES),
  sector: z.string().trim().min(1, 'Name a sector.').max(40),
  region: z.string().trim().min(1, 'Name a region.').max(40),
}).strict()

export async function listClassifications(p: Principal) {
  if (p.type === 'api_key') assertScope(p, 'risk:read')
  const overrides = await query<ClassificationRow>('SELECT * FROM classifications WHERE workspace_id = $1 ORDER BY symbol', [p.workspaceId])
  return overrides
}

/** Reference classification for symbols in use, with an override flag, so the page can show what the override replaces. */
export async function classificationOverview(p: Principal) {
  const rows = await query<{ symbol: string; ref_asset_class: string | null; ref_sector: string | null; ref_region: string | null; in_use: number }>(
    `WITH used AS (SELECT DISTINCT h.symbol FROM holdings h JOIN snapshots s ON s.id = h.snapshot_id WHERE s.workspace_id = $1),
          syms AS (SELECT symbol FROM used UNION SELECT symbol FROM classifications WHERE workspace_id = $1)
     SELECT y.symbol, r.asset_class AS ref_asset_class, r.sector AS ref_sector, r.region AS ref_region, (y.symbol IN (SELECT symbol FROM used))::int AS in_use
       FROM syms y LEFT JOIN reference_instruments r ON r.symbol = y.symbol ORDER BY y.symbol`,
    [p.workspaceId],
  )
  return rows
}

export async function upsertClassification(p: Principal, input: unknown): Promise<ClassificationRow> {
  assertCan(p, 'edit')
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new AppError('INVALID_CLASSIFICATION', parsed.error.issues[0]!.message)
  const d = parsed.data
  const row = (await one<ClassificationRow>(
    `INSERT INTO classifications(id, workspace_id, symbol, asset_class, sector, region) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (workspace_id, symbol) DO UPDATE SET asset_class = EXCLUDED.asset_class, sector = EXCLUDED.sector, region = EXCLUDED.region, version = classifications.version + 1
     RETURNING *`,
    [newId('cls'), p.workspaceId, d.symbol, d.asset_class, d.sector, d.region],
  ))!
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'classification.upsert', target: d.symbol, metadata: { asset_class: d.asset_class, sector: d.sector, region: d.region } })
  await markStale(p.workspaceId, d.symbol)
  return row
}

export async function deleteClassification(p: Principal, id: string): Promise<void> {
  assertCan(p, 'edit')
  if (!isId('cls', id)) throw new AppError('NOT_FOUND', 'Override not found.')
  const r = await one<{ symbol: string }>('DELETE FROM classifications WHERE id = $1 AND workspace_id = $2 RETURNING symbol', [id, p.workspaceId])
  if (!r) throw new AppError('NOT_FOUND', 'Override not found.')
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'classification.delete', target: r.symbol })
  await markStale(p.workspaceId, r.symbol)
}

/**
 * An override changes the inputs of every snapshot holding the symbol (5.9): they are marked stale and recomputed, oldest first,
 * through the queue. Metrics are deterministic, so the recompute converges whatever order jobs run in.
 */
export async function markStale(workspaceId: string, symbol: string): Promise<number> {
  const affected = await tx(async (t) => {
    const rows = await t.rows<{ id: string; portfolio_id: string; version: number; as_of: string }>(
      `UPDATE snapshots s SET status = 'stale', updated_at = now() WHERE s.workspace_id = $1 AND s.status = 'ready' AND EXISTS (SELECT 1 FROM holdings h WHERE h.snapshot_id = s.id AND h.symbol = $2)
       RETURNING s.id, s.portfolio_id, s.version, s.as_of`,
      [workspaceId, symbol],
    )
    for (const s of rows) await enqueueCompute(t, s, 'recompute_stale')
    return rows
  })
  for (const pid of new Set(affected.map((a) => a.portfolio_id))) await drainJobs({ portfolioId: pid })
  if (affected.length) await dispatchOutbox()
  return affected.length
}
