import { Injectable, Optional } from "@nestjs/common";
import { err, ok, type Result } from "neverthrow";
import { env } from "../../../../config/env";
import { DatabaseService } from "../../../../infrastructure/database";
import { MembershipsRepository } from "../../infrastructure/repositories/memberships.repository";

export type UserDeletionPolicyError = { type: "USER_OWNS_ORGANIZATION" };

@Injectable()
export class CanDeleteUserQuery {
  constructor(
    private readonly memberships: MembershipsRepository,
    @Optional() private readonly database?: DatabaseService,
  ) {}

  async execute(userId: string): Promise<Result<void, UserDeletionPolicyError>> {
    if (env.TENANCY_MODE === "single") return ok(undefined);
    const run = () => this.memberships.hasOwnerMembership(userId);
    const result =
      typeof this.database?.withSystemScope === "function"
        ? await this.database.withSystemScope(run)
        : await run();
    if (result.isOk() && !result.value) return ok(undefined);
    return err({ type: "USER_OWNS_ORGANIZATION" });
  }
}
