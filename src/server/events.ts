import type { Tx } from './db'

export type Topic =
  | 'snapshot.ingested' | 'snapshot.failed' | 'metrics.ready' | 'risk.computed'
  | 'alert.opened' | 'alert.updated' | 'alert.escalated' | 'alert.acknowledged' | 'alert.resolved'

/** Webhook event types a customer can subscribe to (SYSTEM_ARCH 7.13). */
export const WEBHOOK_EVENTS = ['alert.opened', 'alert.escalated', 'alert.resolved', 'risk.computed'] as const

/** Write a domain event to the outbox in the same transaction as the state change it describes. Per-workspace order is the id order. */
export async function emit(t: Pick<Tx, 'rows'>, workspaceId: string, topic: Topic, payload: Record<string, unknown>): Promise<void> {
  await t.rows('INSERT INTO outbox(workspace_id, topic, payload) VALUES ($1,$2,$3::jsonb)', [workspaceId, topic, JSON.stringify(payload)])
}
