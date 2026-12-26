import { Prisma, PrismaClient } from "@prisma/client";
import { lockReconciliationOwner } from "../../reconciliation/infrastructure/reconciliationLocks";
import {
  OperationApplicationError,
  OperationCategory,
  OperationCategoryRepository,
  SaveOperationCategory,
} from "../application";
import {
  createCursorPage,
  CursorContext,
  CursorPage,
  invalidPagination,
  paginationCursorCodec,
  PaginationCursorCodec,
  PaginationRequest,
} from "../../pagination";

export class PrismaOperationCategoryRepository
  implements OperationCategoryRepository
{
  public constructor(
    private readonly prisma: PrismaClient,
    private readonly cursors: PaginationCursorCodec = paginationCursorCodec
  ) {}

  public async listByOwner(
    ownerId: number,
    pagination: PaginationRequest
  ): Promise<CursorPage<OperationCategory>> {
    const context = this.cursorContext(ownerId);
    const position =
      pagination.cursor == null
        ? null
        : this.cursors.decode(context, pagination.cursor);
    if (
      position !== null &&
      (position.length !== 2 ||
        typeof position[0] !== "string" ||
        typeof position[1] !== "number" ||
        !Number.isSafeInteger(position[1]) ||
        position[1] <= 0)
    ) {
      throw invalidPagination();
    }

    const afterName = position?.[0] as string | undefined;
    const afterId = position?.[1] as number | undefined;
    const where: Prisma.OperationCategoryWhereInput =
      afterName === undefined || afterId === undefined
        ? { userId: ownerId }
        : {
            userId: ownerId,
            OR: [
              { name: { gt: afterName } },
              { name: afterName, id: { gt: afterId } },
            ],
          };
    const rows = await this.prisma.operationCategory.findMany({
      where,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: pagination.limit + 1,
    });
    return createCursorPage(
      rows.map(this.toCategory),
      pagination,
      context,
      (row) => [row.name, row.id],
      this.cursors
    );
  }

  public async findById(
    id: number,
    ownerId: number
  ): Promise<OperationCategory | null> {
    const row = await this.prisma.operationCategory.findFirst({
      where: { id, userId: ownerId },
    });
    return row == null ? null : this.toCategory(row);
  }

  public async create(
    category: SaveOperationCategory
  ): Promise<OperationCategory> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockReconciliationOwner(tx, category.ownerId);
        await this.assertParent(tx, category.ownerId, category.parentId);
        return this.toCategory(
          await tx.operationCategory.create({
            data: {
              userId: category.ownerId,
              name: category.name,
              color: category.color,
              icon: category.icon,
              parentId: category.parentId,
              emoji: category.emoji,
            },
          })
        );
      });
    } catch (error) {
      this.rethrowConflict(error);
    }
  }

  public async update(
    id: number,
    category: SaveOperationCategory
  ): Promise<OperationCategory | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockReconciliationOwner(tx, category.ownerId);
        const where = { id, userId: category.ownerId };
        const current = await tx.operationCategory.findUnique({
          where: { id_userId: where },
          select: { parentId: true },
        });
        if (current === null) return null;
        if (
          category.parentId !== undefined &&
          category.parentId !== current.parentId
        ) {
          await this.assertParent(tx, category.ownerId, category.parentId, id);
        }

        return this.toCategory(
          await tx.operationCategory.update({
            where: { id_userId: where },
            data: {
              name: category.name,
              color: category.color,
              icon: category.icon,
              parentId: category.parentId,
              emoji: category.emoji,
            },
          })
        );
      });
    } catch (error) {
      this.rethrowConflict(error);
    }
  }

  public async delete(id: number, ownerId: number): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockReconciliationOwner(tx, ownerId);
        const result = await tx.operationCategory.deleteMany({
          where: { id, userId: ownerId },
        });
        return result.count === 1;
      });
    } catch (error) {
      if (this.hasPrismaCode(error, "P2003")) {
        throw new OperationApplicationError("CATEGORY_IN_USE");
      }
      throw error;
    }
  }

  // Every category write takes the owner lock before reading the tree.
  private async assertParent(
    tx: Prisma.TransactionClient,
    userId: number,
    parentId: number | null | undefined,
    id?: number
  ): Promise<void> {
    if (parentId == null) return;
    if (parentId === id)
      throw new OperationApplicationError("INVALID_CATEGORY_PARENT");

    const parent = await tx.operationCategory.findUnique({
      where: { id_userId: { id: parentId, userId } },
      select: { parentId: true },
    });
    if (parent === null)
      throw new OperationApplicationError("CATEGORY_NOT_FOUND");
    if (parent.parentId !== null) {
      throw new OperationApplicationError("INVALID_CATEGORY_PARENT");
    }
    if (
      id !== undefined &&
      (await tx.operationCategory.findFirst({
        where: { userId, parentId: id },
        select: { id: true },
      }))
    ) {
      throw new OperationApplicationError("INVALID_CATEGORY_PARENT");
    }
  }

  private readonly toCategory = (row: {
    id: number;
    userId: number;
    name: string;
    color: string | null;
    icon: string | null;
    parentId: number | null;
    emoji: string | null;
    fixedKind?: "CHARGE" | "REVENU" | null;
  }): OperationCategory => ({
    id: row.id,
    ownerId: row.userId,
    name: row.name,
    color: row.color,
    icon: row.icon,
    parentId: row.parentId,
    emoji: row.emoji,
    ...(row.fixedKind == null ? {} : { fixedKind: row.fixedKind }),
  });

  private cursorContext(ownerId: number): CursorContext {
    return {
      resource: "operation-categories",
      scope: `owner:${ownerId}`,
    };
  }

  private rethrowConflict(error: unknown): never {
    if (this.hasPrismaCode(error, "P2002")) {
      throw new OperationApplicationError("CATEGORY_NAME_CONFLICT");
    }
    throw error;
  }

  private hasPrismaCode(error: unknown, code: string): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === code
    );
  }
}
