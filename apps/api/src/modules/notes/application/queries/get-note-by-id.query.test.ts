import { describe, it, expect, vi, beforeEach } from "vitest";
import { GetNoteByIdQuery } from "./get-note-by-id.query";
import { NotesRepository } from "../../infrastructure/repositories/notes.repository";
import { Note } from "../../domain/entities/note.entity";
import { ok } from "neverthrow";
import type { AuthorizationService } from "../../../../infrastructure/authorization";

const ACTOR = { sub: "admin-1", email: "admin@example.com", role: "admin" } as const;

describe("GetNoteByIdQuery", () => {
  let query: GetNoteByIdQuery;
  let repository: NotesRepository;

  beforeEach(() => {
    repository = {
      findById: vi.fn(),
    } as unknown as NotesRepository;

    const authorization = {
      check: vi.fn().mockReturnValue({ allowed: true }),
    } as unknown as AuthorizationService;
    query = new GetNoteByIdQuery(repository, authorization);
  });

  it("should return NOTE_NOT_FOUND if repository returns null", async () => {
    // Arrange
    vi.mocked(repository.findById).mockResolvedValue(ok(null));

    // Act
    const result = await query.execute("123", ACTOR);

    // Assert
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error).toEqual({ type: "NOTE_NOT_FOUND", noteId: "123" });
    }
  });

  it("should return ok with note if found", async () => {
    // Arrange
    const note = Note.fromPersistence({
      id: "123",
      title: "My Title",
      content: "Content",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    vi.mocked(repository.findById).mockResolvedValue(ok(note));

    // Act
    const result = await query.execute("123", ACTOR);

    // Assert
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toBe(note);
    }
  });

  it("checks the requested note action rather than forcing notes:read", async () => {
    const note = Note.fromPersistence({
      id: "123",
      title: "My Title",
      content: "Content",
      tenantId: "tenant-1",
      createdBy: "owner-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const authorization = {
      check: vi.fn().mockReturnValue({ allowed: false }),
    } as unknown as AuthorizationService;
    const restrictedQuery = new GetNoteByIdQuery(repository, authorization);
    vi.mocked(repository.findById).mockResolvedValue(ok(note));

    const result = await restrictedQuery.execute("123", ACTOR, "notes:update");

    expect(result.isErr()).toBe(true);
    expect(authorization.check).toHaveBeenCalledWith(
      expect.objectContaining({ action: "notes:update", resourceType: "note", resource: note }),
    );
  });
});
