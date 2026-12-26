export type OperationCategory = Readonly<{
  id: number;
  ownerId: number;
  name: string;
  color: string | null;
  icon: string | null;
  parentId: number | null;
  emoji: string | null;
  fixedKind?: "CHARGE" | "REVENU" | null;
}>;

export type SaveOperationCategory = Readonly<{
  ownerId: number;
  name: string;
  color: string | null;
  /** `undefined` à la mise à jour : icône existante conservée. */
  icon?: string | null;
  parentId?: number | null;
  emoji?: string | null;
}>;

export interface OperationCategoryRepository {
  listByOwner(
    ownerId: number,
    pagination: PaginationRequest
  ): Promise<CursorPage<OperationCategory>>;
  findById(id: number, ownerId: number): Promise<OperationCategory | null>;
  create(category: SaveOperationCategory): Promise<OperationCategory>;
  update(
    id: number,
    category: SaveOperationCategory
  ): Promise<OperationCategory | null>;
  delete(id: number, ownerId: number): Promise<boolean>;
}
import { CursorPage, PaginationRequest } from "../../pagination";
