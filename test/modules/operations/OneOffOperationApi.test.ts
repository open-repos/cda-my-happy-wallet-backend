/// <reference path="../../../src/utils/custom.d.ts" />

import assert from "assert";
import swagger from "../../../src/utils/swagger.def";
import { NextFunction, Request, Response } from "express";
import supertest from "supertest";
import {
  OneOffOperationRepository,
  OneOffOperationUseCases,
  OperationApplicationError,
  OperationCategory,
  OperationCategoryRepository,
  OperationCategoryUseCases,
  SaveOperationCategory,
} from "../../../src/modules/operations/application";
import { OneOffOperation } from "../../../src/modules/operations/domain";
import { OneOffOperationController } from "../../../src/modules/operations/presentation";
import { ErrorCode, ErrorException } from "../../../src/utils/errors";
import { errorHandler } from "../../../src/middlewares/errorHandler.middleware";
import { createOneOffOperationRouter } from "../../../src/routes/oneOffOperations";
import {
  CursorPage,
  PaginationRequest,
} from "../../../src/modules/pagination";

const express = require("express") as typeof import("express");

class ApiCategoryRepository implements OperationCategoryRepository {
  public rows: OperationCategory[] = [];
  public isReferenced: (id: number, ownerId: number) => boolean = () => false;
  private nextId = 1;

  public async listByOwner(
    ownerId: number,
    pagination: PaginationRequest
  ): Promise<CursorPage<OperationCategory>> {
    const data = this.rows
      .filter((row) => row.ownerId === ownerId)
      .slice(0, pagination.limit);
    return {
      data,
      meta: { limit: pagination.limit, hasNext: false, nextCursor: null },
    };
  }

  public async findById(
    id: number,
    ownerId: number
  ): Promise<OperationCategory | null> {
    return this.rows.find((row) => row.id === id && row.ownerId === ownerId) ?? null;
  }

  public async create(input: SaveOperationCategory): Promise<OperationCategory> {
    if (this.rows.some((row) => row.ownerId === input.ownerId && row.name === input.name)) {
      throw new OperationApplicationError("CATEGORY_NAME_CONFLICT");
    }
    const row = {
      ...input,
      icon: input.icon ?? null,
      emoji: input.emoji ?? null,
      parentId: input.parentId ?? null,
      id: this.nextId++,
    };
    this.rows = [...this.rows, row];
    return row;
  }

  public async update(
    id: number,
    input: SaveOperationCategory
  ): Promise<OperationCategory | null> {
    const existing = await this.findById(id, input.ownerId);
    if (existing == null) return null;
    const row = {
      ...input,
      icon: input.icon === undefined ? existing.icon : input.icon,
      emoji: input.emoji === undefined ? existing.emoji : input.emoji,
      parentId: input.parentId === undefined ? existing.parentId : input.parentId,
      id,
    };
    this.rows = this.rows.map((item) =>
      item.id === id && item.ownerId === input.ownerId ? row : item
    );
    return row;
  }

  public async delete(id: number, ownerId: number): Promise<boolean> {
    if (this.isReferenced(id, ownerId)) {
      throw new OperationApplicationError("CATEGORY_IN_USE");
    }
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (row) => row.id !== id || row.ownerId !== ownerId
    );
    return before !== this.rows.length;
  }
}

class ApiOperationRepository implements OneOffOperationRepository {
  public rows: OneOffOperation[] = [];
  private nextId = 1;

  public async listByOwner(
    ownerId: number,
    pagination: PaginationRequest
  ): Promise<CursorPage<OneOffOperation>> {
    const data = this.rows
      .filter((row) => row.ownerId === ownerId)
      .slice(0, pagination.limit);
    return {
      data,
      meta: { limit: pagination.limit, hasNext: false, nextCursor: null },
    };
  }

  public async listTitleSuggestions(
    ownerId: number,
    pagination: PaginationRequest
  ): Promise<CursorPage<string>> {
    const titles = [
      ...new Set(
        this.rows
          .filter((row) => row.ownerId === ownerId)
          .map((row) => row.title)
      ),
    ].sort();
    return {
      data: titles.slice(0, pagination.limit),
      meta: { limit: pagination.limit, hasNext: false, nextCursor: null },
    };
  }

  public async findById(
    id: number,
    ownerId: number
  ): Promise<OneOffOperation | null> {
    return this.rows.find((row) => row.id === id && row.ownerId === ownerId) ?? null;
  }

  public async create(operation: OneOffOperation): Promise<OneOffOperation> {
    const row = this.copy(operation, this.nextId++);
    this.rows = [...this.rows, row];
    return row;
  }

  public async update(
    operation: OneOffOperation
  ): Promise<OneOffOperation | null> {
    if (operation.id == null || (await this.findById(operation.id, operation.ownerId)) == null) {
      return null;
    }
    this.rows = this.rows.map((row) =>
      row.id === operation.id && row.ownerId === operation.ownerId
        ? operation
        : row
    );
    return operation;
  }

  public async delete(id: number, ownerId: number): Promise<boolean> {
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (row) => row.id !== id || row.ownerId !== ownerId
    );
    return before !== this.rows.length;
  }

  public referencesCategory(id: number, ownerId: number): boolean {
    return this.rows.some(
      (row) => row.categoryId === id && row.ownerId === ownerId
    );
  }

  private copy(operation: OneOffOperation, id: number): OneOffOperation {
    return OneOffOperation.create({
      id,
      ownerId: operation.ownerId,
      title: operation.title,
      amount: (operation.money.minorUnits / 100).toFixed(2),
      currency: operation.money.currency,
      kind: operation.kind,
      operationDate: operation.operationDate,
      category: { id: operation.categoryId, ownerId: operation.ownerId },
    });
  }
}

const authenticate = (req: Request, _: Response, next: NextFunction) => {
  if (req.headers.authorization === "Bearer owner") {
    req.user = { id: 7 };
    return next();
  }
  if (req.headers.authorization === "Bearer other") {
    req.user = { id: 8 };
    return next();
  }
  return next(new ErrorException(ErrorCode.Unauthorized));
};

async function run() {
  const categoryRepository = new ApiCategoryRepository();
  const operationRepository = new ApiOperationRepository();
  categoryRepository.isReferenced = (id, ownerId) =>
    operationRepository.referencesCategory(id, ownerId);
  const controller = new OneOffOperationController(
    new OneOffOperationUseCases(operationRepository, categoryRepository),
    new OperationCategoryUseCases(categoryRepository)
  );
  const app = express();
  app.use(express.json());
  app.use(createOneOffOperationRouter(controller, authenticate));
  app.use(errorHandler);

  const unauthenticated = await supertest(app).get("/operations");
  assert.strictEqual(unauthenticated.status, 401);

  const invalidLimit = await supertest(app)
    .get("/operations?limit=101")
    .set("Authorization", "Bearer owner");
  assert.strictEqual(invalidLimit.status, 422);

  const emptyCategories = await supertest(app)
    .get("/operation-categories?limit=1")
    .set("Authorization", "Bearer owner");
  assert.deepStrictEqual(emptyCategories.body, {
    data: [],
    meta: { limit: 1, hasNext: false, nextCursor: null },
  });

  const unknownField = await supertest(app)
    .post("/operation-categories")
    .set("Authorization", "Bearer owner")
    .send({ name: "Courses", ownerId: 999 });
  assert.strictEqual(unknownField.status, 422);
  assert.strictEqual(unknownField.body.error.type, "ValidationFailed");

  const categoryResponse = await supertest(app)
    .post("/operation-categories")
    .set("Authorization", "Bearer owner")
    .send({ name: "Courses", color: "#ea7c69" });
  assert.strictEqual(categoryResponse.status, 201);
  assert.deepStrictEqual(categoryResponse.body.data, {
    id: 1,
    name: "Courses",
    color: "#EA7C69",
    icon: null,
    emoji: null,
    parentId: null,
  });
  assert.strictEqual(categoryResponse.body.data.ownerId, undefined);

  for (const icon of ["brands:github", "solid:not-an-icon", "utensils", 42]) {
    const invalidIcon = await supertest(app)
      .post("/operation-categories")
      .set("Authorization", "Bearer owner")
      .send({ name: "Icône invalide", icon });
    assert.strictEqual(invalidIcon.status, 422, `icon ${icon}`);
    assert.strictEqual(invalidIcon.body.error.type, "ValidationFailed");
    assert.strictEqual(
      invalidIcon.body.error.details.code,
      "INVALID_CATEGORY_ICON"
    );
  }

  const iconResponse = await supertest(app)
    .post("/operation-categories")
    .set("Authorization", "Bearer owner")
    .send({ name: "Restaurants", icon: "solid:utensils" });
  assert.strictEqual(iconResponse.status, 201);
  assert.deepStrictEqual(iconResponse.body.data, {
    id: 2,
    name: "Restaurants",
    color: null,
    icon: "solid:utensils",
    emoji: null,
    parentId: null,
  });
  const keptIcon = await supertest(app)
    .put("/operation-categories/2")
    .set("Authorization", "Bearer owner")
    .send({ name: "Restaurants et cafés", color: "#336699" });
  assert.strictEqual(keptIcon.status, 200);
  assert.strictEqual(keptIcon.body.data.icon, "solid:utensils");
  const foreignIcon = await supertest(app)
    .put("/operation-categories/2")
    .set("Authorization", "Bearer other")
    .send({ name: "Intrusion", icon: "regular:heart" });
  assert.strictEqual(foreignIcon.status, 404);
  const clearedIcon = await supertest(app)
    .put("/operation-categories/2")
    .set("Authorization", "Bearer owner")
    .send({ name: "Restaurants et cafés", icon: null });
  assert.strictEqual(clearedIcon.status, 200);
  assert.strictEqual(clearedIcon.body.data.icon, null);
  const deletedIcon = await supertest(app)
    .delete("/operation-categories/2")
    .set("Authorization", "Bearer owner");
  assert.strictEqual(deletedIcon.status, 204);

  const duplicate = await supertest(app)
    .post("/operation-categories")
    .set("Authorization", "Bearer owner")
    .send({ name: "Courses" });
  assert.strictEqual(duplicate.status, 409);
  assert.strictEqual(duplicate.body.error.details.code, "CATEGORY_NAME_CONFLICT");

  const invalidCalendarDate = await supertest(app)
    .post("/operations")
    .set("Authorization", "Bearer owner")
    .send({
      title: "Date impossible",
      amount: "10.00",
      currency: "EUR",
      kind: "DEPENSE",
      operationDate: "2026-02-31",
      categoryId: 1,
    });
  assert.strictEqual(invalidCalendarDate.status, 422);
  assert.strictEqual(
    invalidCalendarDate.body.error.details.code,
    "INVALID_OPERATION_DATE"
  );

  const excessivePrecision = await supertest(app)
    .post("/operations")
    .set("Authorization", "Bearer owner")
    .send({
      title: "Montant arrondi interdit",
      amount: 10.999,
      currency: "EUR",
      kind: "DEPENSE",
      operationDate: "2026-08-10",
      categoryId: 1,
    });
  assert.strictEqual(excessivePrecision.status, 422);

  const created = await supertest(app)
    .post("/operations")
    .set("Authorization", "Bearer owner")
    .send({
      title: "Marché",
      amount: "12.30",
      currency: "eur",
      kind: "DEPENSE",
      operationDate: "2026-08-10",
      categoryId: 1,
    });
  assert.strictEqual(created.status, 201);
  assert.strictEqual(created.headers.location, "/operations/1");
  assert.deepStrictEqual(created.body.data, {
    id: 1,
    title: "Marché",
    amount: "12.30",
    currency: "EUR",
    type: "DEPENSE",
    operationDate: "2026-08-10",
    categoryId: 1,
  });
  assert.strictEqual(created.body.data.ownerId, undefined);

  const hiddenFromOtherOwner = await supertest(app)
    .get("/operations/1")
    .set("Authorization", "Bearer other");
  assert.strictEqual(hiddenFromOtherOwner.status, 404);

  const categoryInUse = await supertest(app)
    .delete("/operation-categories/1")
    .set("Authorization", "Bearer owner");
  assert.strictEqual(categoryInUse.status, 409);
  assert.strictEqual(categoryInUse.body.error.details.code, "CATEGORY_IN_USE");

  const invalidId = await supertest(app)
    .get("/operations/not-a-number")
    .set("Authorization", "Bearer owner");
  assert.strictEqual(invalidId.status, 400);

  assert.strictEqual(
    (
      await supertest(app)
        .delete("/operations/1")
        .set("Authorization", "Bearer owner")
    ).status,
    204
  );
  assert.strictEqual(
    (
      await supertest(app)
        .delete("/operation-categories/1")
        .set("Authorization", "Bearer owner")
    ).status,
    204
  );

  const categoryInput = (
    swagger as unknown as {
      components: {
        schemas: Record<
          string,
          { properties: Record<string, Record<string, unknown>> }
        >;
      };
    }
  ).components.schemas.OperationCategoryInput;
  assert.strictEqual(categoryInput.properties.icon?.nullable, true);
  assert.strictEqual(
    categoryInput.properties.icon?.pattern,
    "^(solid|regular):[a-z0-9-]+$"
  );
}

run()
  .then(() => console.log("One-off operation API tests passed"))
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
