import { Injectable } from "@nestjs/common";
import { and, inArray, isNull } from "drizzle-orm";
import { DatabaseService } from "../../../../infrastructure/database";
import { TenantContextService } from "../../../../infrastructure/database";
import { BaseRepository } from "../../../../infrastructure/database";
import { organizations, type OrganizationRow } from "../schemas/organizations.schema";
import { Organization } from "../../domain/entities/tenancy.entity";
import { ok, type Result } from "neverthrow";

@Injectable()
export class OrganizationsRepository extends BaseRepository<Organization, OrganizationRow> {
  constructor(database: DatabaseService, tenantContext: TenantContextService) {
    super(organizations, database, tenantContext, false);
  }

  protected toDomain(row: OrganizationRow): Organization {
    return Organization.fromPersistence({
      id: row.id,
      name: row.name,
      slug: row.slug,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  findBySlug(slug: string): Promise<Result<Organization | null, never>> {
    return this.findOne({ slug });
  }

  async findByIds(ids: string[]): Promise<Result<Organization[], never>> {
    if (ids.length === 0) return ok([]);
    const db = this.getDb();
    const rows = await (
      db as unknown as {
        select: () => {
          from: (t: unknown) => { where: (c: unknown) => Promise<OrganizationRow[]> };
        };
      }
    )
      .select()
      .from(organizations)
      .where(and(inArray(organizations.id, ids), isNull(organizations.deletedAt)));
    return ok(rows.map((r) => this.toDomain(r)));
  }
}
