import type { Tx } from '../db/client';
import { auditLog } from '../db/schema';
export async function audit(tx: Tx, me: { id: number } | null, action: string, entity: string, entityId: string | number | null, data?: unknown) {
  await tx.insert(auditLog).values({ userId: me?.id ?? null, action, entity, entityId: entityId === null ? null : String(entityId), data: data ?? null });
}
