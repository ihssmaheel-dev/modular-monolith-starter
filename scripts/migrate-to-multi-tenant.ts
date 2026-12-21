import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { organizations } from "../apps/api/src/modules/tenancy/infrastructure/schemas/organizations.schema";
import { memberships } from "../apps/api/src/modules/tenancy/infrastructure/schemas/memberships.schema";
import { users } from "../apps/api/src/modules/users/infrastructure/schemas/user.schema";
import { notes } from "../apps/api/src/modules/notes/infrastructure/schemas/note.schema";
import { files } from "../apps/api/src/modules/files/infrastructure/schemas/file.schema";
import { outboxEvents } from "../apps/api/src/infrastructure/outbox/schemas/outbox.schema";
import { operationReceipts } from "../apps/api/src/infrastructure/idempotency/schemas/operation-receipt.schema";
import { notifications } from "../apps/api/src/modules/notifications/infrastructure/schemas/notifications.schema";
import { notificationBatches } from "../apps/api/src/modules/notifications/infrastructure/schemas/batches.schema";
import { notificationDeliveryIntents } from "../apps/api/src/modules/notifications/infrastructure/schemas/delivery-intents.schema";
import { dsrRequests } from "../apps/api/src/modules/privacy/infrastructure/schemas/privacy.schema";

export interface MigrationOptions {
  organizationName?: string;
  organizationSlug?: string;
  dryRun?: boolean;
}

export interface MigrationResult {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  membershipsCreated: number;
  notesBackfilled: number;
  filesBackfilled: number;
  auditLogsBackfilled: number;
  outboxEventsBackfilled: number;
  operationReceiptsBackfilled: number;
  notificationsBackfilled: number;
  notificationBatchesBackfilled: number;
  notificationDeliveryIntentsBackfilled: number;
  dsrRequestsBackfilled: number;
  isDryRun: boolean;
}

type DbInstance = NodePgDatabase<Record<string, unknown>>;

class DryRunRollbackError extends Error {
  constructor(public readonly result: MigrationResult) {
    super("MIGRATION_DRY_RUN_ROLLBACK");
  }
}

async function resolveOrganization(
  tx: DbInstance,
  name: string,
  slug: string,
): Promise<{ id: string; name: string; slug: string }> {
  const existing = await tx
    .select()
    .from(organizations)
    .where(and(eq(organizations.slug, slug), isNull(organizations.deletedAt)))
    .limit(1);
  if (existing.length > 0 && existing[0]) {
    return { id: existing[0].id, name: existing[0].name, slug: existing[0].slug };
  }

  const allUsers = await tx.select().from(users).where(isNull(users.deletedAt)).limit(1);
  const creatorId = allUsers[0]?.id ?? "00000000-0000-0000-0000-000000000000";
  const orgId = randomUUID();

  await tx.insert(organizations).values({
    id: orgId,
    name,
    slug,
    createdBy: creatorId,
  });

  return { id: orgId, name, slug };
}

async function backfillMemberships(tx: DbInstance, orgId: string): Promise<number> {
  const allUsers = await tx.select().from(users).where(isNull(users.deletedAt));
  let count = 0;

  for (const user of allUsers) {
    const existing = await tx.select().from(memberships).where(eq(memberships.userId, user.id));

    const isMemberOfOrg = existing.some((m) => m.tenantId === orgId);
    if (!isMemberOfOrg) {
      const role = user.role === "admin" ? ("owner" as const) : ("member" as const);
      const inserted = await tx
        .insert(memberships)
        .values({
          id: randomUUID(),
          tenantId: orgId,
          userId: user.id,
          userEmail: user.email,
          userName: user.name,
          role,
        })
        .onConflictDoNothing({ target: [memberships.tenantId, memberships.userId] })
        .returning({ id: memberships.id });
      if (inserted.length > 0) count++;
    }
  }

  return count;
}

async function backfillRecords(tx: DbInstance, orgId: string) {
  const now = new Date();
  // Queries execute sequentially on the single transaction client (node-postgres constraint).
  // Legacy audit_logs with NULL tenantId remain untouched because audit_logs is append-only immutable.
  const noteRows = await tx
    .update(notes)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(notes.tenantId))
    .returning({ id: notes.id });
  const fileRows = await tx
    .update(files)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(files.tenantId))
    .returning({ id: files.id });
  const outboxRows = await tx
    .update(outboxEvents)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(outboxEvents.tenantId))
    .returning({ id: outboxEvents.id });
  const receiptRows = await tx
    .update(operationReceipts)
    .set({ tenantId: orgId })
    .where(isNull(operationReceipts.tenantId))
    .returning({ id: operationReceipts.id });
  const notificationRows = await tx
    .update(notifications)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(notifications.tenantId))
    .returning({ id: notifications.id });
  const batchRows = await tx
    .update(notificationBatches)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(notificationBatches.tenantId))
    .returning({ id: notificationBatches.id });
  const intentRows = await tx
    .update(notificationDeliveryIntents)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(notificationDeliveryIntents.tenantId))
    .returning({ id: notificationDeliveryIntents.id });
  const dsrRows = await tx
    .update(dsrRequests)
    .set({ tenantId: orgId, updatedAt: now })
    .where(isNull(dsrRequests.tenantId))
    .returning({ id: dsrRowsId() });

  return {
    notesBackfilled: noteRows.length,
    filesBackfilled: fileRows.length,
    auditLogsBackfilled: 0,
    outboxEventsBackfilled: outboxRows.length,
    operationReceiptsBackfilled: receiptRows.length,
    notificationsBackfilled: notificationRows.length,
    notificationBatchesBackfilled: batchRows.length,
    notificationDeliveryIntentsBackfilled: intentRows.length,
    dsrRequestsBackfilled: dsrRows.length,
  };
}

function dsrRowsId() {
  return dsrRequests.id;
}

export async function migrateToMultiTenant(
  db: DbInstance,
  options: MigrationOptions = {},
): Promise<MigrationResult> {
  const orgName = options.organizationName ?? "Default Organization";
  const orgSlug = options.organizationSlug ?? "default";
  const isDryRun = Boolean(options.dryRun);

  try {
    return await db.transaction(async (tx) => {
      if (typeof (tx as { execute?: unknown }).execute === "function") {
        await tx.execute(sql`SELECT set_config('app.system_scope', 'true', true)`);
      }
      const org = await resolveOrganization(tx, orgName, orgSlug);
      const membershipsCreated = await backfillMemberships(tx, org.id);
      const records = await backfillRecords(tx, org.id);

      const result: MigrationResult = {
        organizationId: org.id,
        organizationName: org.name,
        organizationSlug: org.slug,
        membershipsCreated,
        ...records,
        isDryRun: false,
      };

      if (isDryRun) {
        throw new DryRunRollbackError({ ...result, isDryRun: true });
      }

      return result;
    });
  } catch (error) {
    if (error instanceof DryRunRollbackError) {
      return error.result;
    }
    throw error;
  }
}
