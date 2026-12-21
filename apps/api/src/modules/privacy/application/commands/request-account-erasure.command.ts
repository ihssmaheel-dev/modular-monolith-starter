import { Injectable, Optional } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { err, ok, Result } from "neverthrow";
import type { AuthenticatedUser } from "@repo/contracts";
import { DatabaseService } from "../../../../infrastructure/database";
import { DistributedCacheService } from "../../../../infrastructure/cache/distributed-cache.service";
import { SessionService } from "../../../../infrastructure/session/session.service";
import { OutboxService } from "../../../../infrastructure/outbox/outbox.service";
import { GetUserByIdQuery } from "../../../users/application/queries/get-user-by-id.query";
import { VerifyUserCredentialsQuery } from "../../../users/application/queries/verify-user-credentials.query";
import { AnonymizeUserCommand } from "../../../users/application/commands/anonymize-user.command";
import { IncrementAuthVersionCommand } from "../../../users/application/commands/increment-auth-version.command";
import { ListOrganizationsQuery } from "../../../tenancy/application/queries/list-organizations.query";
import { CanDeleteUserQuery } from "../../../tenancy/application/queries/can-delete-user.query";
import { PurgeUserTenancyDataCommand } from "../../../tenancy/application/commands/purge-user-tenancy-data.command";
import { DsrRequest } from "../../domain/entities/dsr.entity";
import type { PrivacyError } from "../../domain/errors/privacy.errors";
import { AccountErasureRequestedEvent } from "../../domain/events/privacy.events";
import { PrivacyRepository } from "../../infrastructure/repositories/privacy.repository";

const GRACE_DAYS = 30;
const EXPORT_PAGE_LIMIT = 100;

/**
 * GDPR Art. 17 in two phases (C03): this request revokes access, anonymizes
 * identifiers, and commits an erasure PLAN (tenant scope list) — all
 * transaction-safe row work. Notes/files bytes are destroyed later by
 * PurgeExpiredErasuresCommand, because S3 deletions cannot roll back with
 * the database transaction. Final soft deletion follows the 30-day grace
 * period and preserves the anonymous identity key for historical records.
 */
@Injectable()
export class RequestAccountErasureCommand {
  constructor(
    private readonly requests: PrivacyRepository,
    private readonly getUserById: GetUserByIdQuery,
    private readonly verifyCredentials: VerifyUserCredentialsQuery,
    private readonly anonymizeUser: AnonymizeUserCommand,
    private readonly incrementAuthVersion: IncrementAuthVersionCommand,
    private readonly sessions: SessionService,
    private readonly listOrganizations: ListOrganizationsQuery,
    private readonly canDeleteUser: CanDeleteUserQuery,
    private readonly purgeTenancy: PurgeUserTenancyDataCommand,
    private readonly cache: DistributedCacheService,
    private readonly outbox: OutboxService,
    private readonly events: EventEmitter2,
    @Optional() private readonly database?: DatabaseService,
  ) {}

  async execute(
    actor: AuthenticatedUser,
    password: string,
  ): Promise<Result<DsrRequest, PrivacyError>> {
    const userResult = await this.getUserById.execute(actor.sub);
    if (userResult.isErr()) return err({ type: "ERASURE_FAILED" });
    const verified = await this.verifyCredentials.execute(userResult.value.email, password);
    if (verified.isErr() || !verified.value || verified.value.id !== actor.sub) {
      return err({ type: "INVALID_PASSWORD" });
    }
    const passwordHash = await this.anonymizeUser.preparePasswordHash();
    const operation = () => this.persist(actor, verified.value!.email, passwordHash);
    const result = this.database
      ? await this.database.withResultTransaction(operation)
      : await operation();
    if (result.isErr())
      return result.mapErr((error) =>
        error.type === "TRANSACTION_FAILED" ? { type: "ERASURE_FAILED" } : error,
      );
    const cleanup = async () => {
      await this.sessions.revokeAllForUser(actor.sub);
      await this.cache.invalidateGlobal(`user:${actor.sub}`);
    };
    if (this.database) await this.database.runAfterCommit(cleanup, "privacy:erasure-sessions");
    else await cleanup();
    return ok(result.value);
  }

  private persist(
    actor: AuthenticatedUser,
    email: string,
    passwordHash: string,
  ): Promise<Result<DsrRequest, PrivacyError>> {
    const run = async (): Promise<Result<DsrRequest, PrivacyError>> => {
      const existing = await this.requests.findPendingErasureForSubject(actor.sub);
      if (existing.isErr()) return err({ type: "ERASURE_FAILED" });
      if (existing.value) return err({ type: "ERASURE_ALREADY_REQUESTED" });

      const deletable = await this.canDeleteUser.execute(actor.sub);
      if (deletable.isErr()) return err({ type: "LAST_OWNER_BLOCKED" });

      // Page every membership: capping at the first page would leave
      // later organizations unpurged at fulfill time.
      const tenantIds = await this.collectTenantIds(actor);
      if (tenantIds.isErr()) return err(tenantIds.error);

      const version = await this.incrementAuthVersion.execute(actor.sub);
      if (version.isErr()) return err({ type: "ERASURE_FAILED" });

      const anonymized = await this.anonymizeUser.execute(actor.sub, passwordHash);
      if (anonymized.isErr()) return err({ type: "ERASURE_FAILED" });

      const tenancyPurged = await this.purgeTenancy.execute(actor.sub, email);
      if (tenancyPurged.isErr()) return err({ type: "ERASURE_FAILED" });

      await this.requests.expireExportsForSubject?.(actor.sub);

      const expiresAt = new Date(Date.now() + GRACE_DAYS * 24 * 60 * 60 * 1000);
      const created = await this.requests.create({
        type: "ACCOUNT_ERASURE",
        status: "REQUESTED",
        subjectUserId: actor.sub,
        payload: { tenantIds: tenantIds.value },
        expiresAt,
      });
      if (created.isErr()) return err({ type: "ERASURE_FAILED" });

      const dispatched = await this.outbox.dispatchGlobal(
        "privacy.account.erasure.requested",
        new AccountErasureRequestedEvent(created.value.id, actor.sub),
      );
      if (dispatched.isErr()) return err({ type: "ERASURE_FAILED" });

      await this.emitMutated({
        collectionName: "dsr_requests",
        documentId: created.value.id,
        action: "CREATE",
        actorId: actor.sub,
        tenantId: undefined,
        before: null,
        after: { id: created.value.id, type: "ACCOUNT_ERASURE", status: "REQUESTED" },
      });
      return ok(created.value);
    };
    if (this.database?.withAdvisoryLock) {
      return this.database.withAdvisoryLock(`privacy:erasure:${actor.sub}`, run);
    }
    return run();
  }

  private async emitMutated(payload: Record<string, unknown>): Promise<void> {
    if (this.database) {
      await this.database.emitAfterCommit(this.events, "database.mutated", payload);
      return;
    }
    await this.events.emitAsync("database.mutated", payload);
  }

  /**
   * Collects every organization scope for the erasure plan. A single first
   * page is not enough: members past the page limit would otherwise keep
   * their data at fulfill time.
   */
  private async collectTenantIds(
    actor: AuthenticatedUser,
  ): Promise<Result<string[], PrivacyError>> {
    const tenantIds = new Set<string>();
    let page = 1;
    for (;;) {
      const orgsResult = await this.listOrganizations.execute(actor, page, EXPORT_PAGE_LIMIT);
      if (orgsResult.isErr()) return err({ type: "ERASURE_FAILED" });
      for (const access of orgsResult.value.items) {
        tenantIds.add(access.organization.data.id);
      }
      if (page >= orgsResult.value.totalPages) break;
      page += 1;
    }
    return ok([...tenantIds]);
  }
}
