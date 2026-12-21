import { describe, expect, it } from "vitest";
import { hasPermission, matchesPermission, Permissions, resolveUserPermissions } from "./index";

describe("Permissions Engine", () => {
  describe("matchesPermission", () => {
    it("matches exact strings", () => {
      expect(matchesPermission("notes:create", "notes:create")).toBe(true);
      expect(matchesPermission("notes:create", "notes:delete")).toBe(false);
    });

    it("matches global wildcard * without treating bare admin as wildcard", () => {
      expect(matchesPermission("*", "notes:create")).toBe(true);
      expect(matchesPermission("admin", "team:manage")).toBe(false);
    });

    it("matches namespace wildcard e.g. notes:*", () => {
      expect(matchesPermission("notes:*", "notes:create")).toBe(true);
      expect(matchesPermission("notes:*", "notes:delete")).toBe(true);
      expect(matchesPermission("notes:*", "files:read")).toBe(false);
    });

    it("limits write aliases to non-destructive actions", () => {
      expect(matchesPermission("files:write", "files:upload")).toBe(true);
      expect(matchesPermission("files:write", "files:delete")).toBe(false);
      expect(matchesPermission("team:manage", "team:invite")).toBe(true);
    });
  });

  describe("hasPermission", () => {
    const userPerms = ["notes:read", "notes:create", "files:read"];

    it("evaluates mode all", () => {
      expect(hasPermission(userPerms, ["notes:read", "notes:create"], "all")).toBe(true);
      expect(hasPermission(userPerms, ["notes:read", "notes:delete"], "all")).toBe(false);
    });

    it("evaluates mode any", () => {
      expect(hasPermission(userPerms, ["notes:delete", "notes:read"], "any")).toBe(true);
      expect(hasPermission(userPerms, ["team:manage", "users:delete"], "any")).toBe(false);
    });

    it("returns true for empty required list", () => {
      expect(hasPermission(userPerms, [])).toBe(true);
    });
  });

  describe("resolveUserPermissions", () => {
    it("resolves admin role permissions", () => {
      const perms = resolveUserPermissions("admin");
      expect(perms).toContain(Permissions.USERS_DELETE);
      expect(perms).toContain(Permissions.TEAM_MANAGE);
    });

    it("resolves tenant member permissions in tenant scope", () => {
      const perms = resolveUserPermissions("user", "member", [], "tenant");
      expect(perms).toContain(Permissions.FILES_UPLOAD);
      expect(perms).toContain(Permissions.TEAM_READ);
      expect(perms).not.toContain(Permissions.TEAM_MANAGE);
      expect(hasPermission(perms, Permissions.INVITATIONS_READ)).toBe(false);
    });

    it("resolves tenant admin permissions without owner-destructive capabilities", () => {
      const perms = resolveUserPermissions("user", "admin", [], "tenant");
      expect(perms).toContain(Permissions.TEAM_INVITE);
      expect(perms).toContain(Permissions.TEAM_MANAGE);
      expect(perms).not.toContain(Permissions.ORGANIZATIONS_DELETE);
      expect(perms).not.toContain(Permissions.PRIVACY_ERASE_TENANT);
      expect(perms).not.toContain(Permissions.PRIVACY_PURGE_EXECUTE);
    });

    it("does not merge tenantRole permissions in global scope", () => {
      const perms = resolveUserPermissions("user", "owner", [], "global");
      expect(perms).not.toContain(Permissions.TEAM_MANAGE);
      expect(perms).not.toContain(Permissions.ORGANIZATIONS_DELETE);
    });

    it("ignores prototype keys such as toString or constructor in roles", () => {
      expect(resolveUserPermissions("toString", "constructor", [], "tenant")).toEqual([]);
    });

    it("accepts well-formed module permissions and rejects malformed values", () => {
      const perms = resolveUserPermissions(undefined, undefined, [
        "inventory:item:approve",
        "inventory:*",
        "invalid permission",
      ]);
      expect(perms).toContain("inventory:item:approve");
      expect(perms).toContain("inventory:*");
      expect(perms).not.toContain("invalid permission");
    });
  });
});
