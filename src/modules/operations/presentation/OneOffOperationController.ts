import { Request, Response } from "express";
import { getAuthenticatedUserId } from "../../auth/authenticatedRequest";
import {
  OneOffOperationUseCases,
  OperationCategory,
  OperationCategoryUseCases,
} from "../application";
import { OneOffOperation } from "../domain";
import {
  parseOperationListQuery,
  parseResourceId,
  parseTitleSuggestionQuery,
} from "./operationValidators";
import { parsePaginationRequest } from "../../pagination";

export class OneOffOperationController {
  public constructor(
    private readonly operations: OneOffOperationUseCases,
    private readonly categories: OperationCategoryUseCases
  ) {}

  public async listCategories(req: Request, res: Response): Promise<Response> {
    const page = await this.categories.list(
      this.ownerId(req),
      parsePaginationRequest(req.query)
    );
    return res
      .status(200)
      .json({ data: page.data.map(this.categoryDto), meta: page.meta });
  }

  public async createCategory(req: Request, res: Response): Promise<Response> {
    const row = await this.categories.create(this.ownerId(req), req.body);
    return res.status(201).json({ data: this.categoryDto(row) });
  }

  public async updateCategory(req: Request, res: Response): Promise<Response> {
    const row = await this.categories.update(
      this.ownerId(req),
      parseResourceId(req.params.id),
      req.body
    );
    return res.status(200).json({ data: this.categoryDto(row) });
  }

  public async deleteCategory(req: Request, res: Response): Promise<Response> {
    await this.categories.delete(
      this.ownerId(req),
      parseResourceId(req.params.id)
    );
    return res.status(204).send();
  }

  public async listOperations(req: Request, res: Response): Promise<Response> {
    const query = parseOperationListQuery(req.query);
    const page = await this.operations.list(
      this.ownerId(req),
      query.pagination,
      query.filter,
      query.sort
    );
    return res
      .status(200)
      .json({ data: page.data.map(this.operationDto), meta: page.meta });
  }

  public async suggestTitles(req: Request, res: Response): Promise<Response> {
    const query = parseTitleSuggestionQuery(req.query);
    const page = await this.operations.suggestTitles(
      this.ownerId(req),
      query.pagination,
      query.query
    );
    return res
      .status(200)
      .json({ data: page.data.map((title) => ({ title })), meta: page.meta });
  }

  public async getOperation(req: Request, res: Response): Promise<Response> {
    const row = await this.operations.get(
      this.ownerId(req),
      parseResourceId(req.params.id)
    );
    return res.status(200).json({ data: this.operationDto(row) });
  }

  public async createOperation(req: Request, res: Response): Promise<Response> {
    const row = await this.operations.create(this.ownerId(req), req.body);
    res.location(`${req.originalUrl}/${row.id}`);
    return res.status(201).json({ data: this.operationDto(row) });
  }

  public async updateOperation(req: Request, res: Response): Promise<Response> {
    const row = await this.operations.update(
      this.ownerId(req),
      parseResourceId(req.params.id),
      req.body
    );
    return res.status(200).json({ data: this.operationDto(row) });
  }

  public async deleteOperation(req: Request, res: Response): Promise<Response> {
    await this.operations.delete(
      this.ownerId(req),
      parseResourceId(req.params.id)
    );
    return res.status(204).send();
  }

  private ownerId(req: Request): number {
    return Number(getAuthenticatedUserId(req));
  }

  private readonly categoryDto = (category: OperationCategory) => ({
    id: category.id,
    name: category.name,
    color: category.color,
    icon: category.icon,
    parentId: category.parentId,
    emoji: category.emoji,
    ...(category.fixedKind == null ? {} : { fixedKind: category.fixedKind }),
  });

  private readonly operationDto = (operation: OneOffOperation) => ({
    id: operation.id,
    title: operation.title,
    amount: (operation.money.minorUnits / 100).toFixed(2),
    currency: operation.money.currency,
    type: operation.kind,
    operationDate: operation.operationDate,
    categoryId: operation.categoryId,
  });
}
