/// <reference path="../../../src/utils/custom.d.ts" />

import assert from "assert";
import { NextFunction, Request, Response } from "express";
import supertest from "supertest";
import { Prisma, PrismaClient, TypeOperationEnum } from "@prisma/client";
import { errorHandler } from "../../../src/middlewares/errorHandler.middleware";
import { OperationAnalyticsUseCases } from "../../../src/modules/analytics/application";
import {
  PrismaOperationAnalyticsRepository,
  analyticsSql,
} from "../../../src/modules/analytics/infrastructure";
import { OperationAnalyticsController } from "../../../src/modules/analytics/presentation";
import {
  OneOffOperationController,
  OneOffOperationUseCases,
  OperationCategoryUseCases,
  PrismaOneOffOperationRepository,
  PrismaOperationCategoryRepository,
} from "../../../src/modules/operations";
import { createOneOffOperationRouter } from "../../../src/routes/oneOffOperations";
import { createAnalyticsRouter } from "../../../src/routes/analytics";
import { ErrorCode, ErrorException } from "../../../src/utils/errors";

const express = require("express") as typeof import("express");

const databaseUrl = process.env.DATABASE_URL || "";
if (
  !databaseUrl.includes("myhappywallet_test") ||
  !databaseUrl.includes("my-happy-wallet-mysql-test")
) {
  throw new Error("Analytics API tests require the disposable test database.");
}

const prisma = new PrismaClient();
const emails = [
  "analytics-api-owner@example.test",
  "analytics-api-other@example.test",
];

const cleanDatabase = async () => {
  const users = await prisma.utilisateur.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const userIds = users.map((user) => user.id);
  if (userIds.length === 0) return;
  await prisma.oneOffOperationRecord.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.operationCategory.deleteMany({
    where: { userId: { in: userIds }, parentId: { not: null } },
  });
  await prisma.operationCategory.deleteMany({
    where: { userId: { in: userIds } },
  });
  await prisma.utilisateur.deleteMany({ where: { id: { in: userIds } } });
};

const buildApp = (ids: { owner: number; other: number }) => {
  const authenticate = (req: Request, _: Response, next: NextFunction) => {
    if (req.headers.authorization === "Bearer owner")
      req.user = { id: ids.owner };
    else if (req.headers.authorization === "Bearer other")
      req.user = { id: ids.other };
    else return next(new ErrorException(ErrorCode.Unauthorized));
    next();
  };
  const app = express();
  const categories = new PrismaOperationCategoryRepository(prisma);
  app.use(express.json());
  app.use(
    createOneOffOperationRouter(
      new OneOffOperationController(
        new OneOffOperationUseCases(
          new PrismaOneOffOperationRepository(prisma),
          categories
        ),
        new OperationCategoryUseCases(categories)
      ),
      authenticate
    )
  );
  app.use(
    createAnalyticsRouter(
      new OperationAnalyticsController(
        new OperationAnalyticsUseCases(
          new PrismaOperationAnalyticsRepository(prisma)
        )
      ),
      authenticate
    )
  );
  app.use(errorHandler);
  return app;
};

type Seed = [string, string, TypeOperationEnum, number, string?];

const run = async () => {
  await cleanDatabase();
  const [owner, other] = await Promise.all(
    emails.map((email) =>
      prisma.utilisateur.create({
        data: {
          firstname: "Analytics",
          lastname: "Api",
          email,
          password: "not-a-real-password",
        },
      })
    )
  );
  const food = await prisma.operationCategory.create({
    data: { name: "Alimentation", color: "#55AA22", userId: owner.id },
  });
  const leisure = await prisma.operationCategory.create({
    data: { name: "Loisirs", userId: owner.id },
  });
  const otherCategory = await prisma.operationCategory.create({
    data: { name: "Autre", userId: other.id },
  });
  // [date, montant, sens, catégorie, devise]
  const seeds: Seed[] = [
    ["2028-02-28", "10.10", TypeOperationEnum.DEPENSE, food.id],
    ["2028-02-29", "0.01", TypeOperationEnum.DEPENSE, food.id],
    ["2028-02-29", "20.00", TypeOperationEnum.DEPENSE, leisure.id],
    ["2028-03-01", "100.00", TypeOperationEnum.ENTREE, food.id],
    ["2028-03-05", "5.55", TypeOperationEnum.DEPENSE, leisure.id], // dimanche
    ["2028-03-06", "7.00", TypeOperationEnum.DEPENSE, food.id], // lundi
    ["2028-03-06", "999.99", TypeOperationEnum.DEPENSE, food.id, "USD"],
    ["2027-12-31", "3.00", TypeOperationEnum.DEPENSE, food.id],
  ];
  await prisma.oneOffOperationRecord.createMany({
    data: seeds.map(([date, amount, type, categoryId, currency]) => ({
      title: "Opération test",
      amount,
      currency: currency ?? "EUR",
      type,
      operationDate: new Date(`${date}T00:00:00.000Z`),
      userId: owner.id,
      categoryId,
    })),
  });
  await prisma.oneOffOperationRecord.create({
    data: {
      title: "Autre compte",
      amount: "500.00",
      currency: "EUR",
      type: TypeOperationEnum.DEPENSE,
      operationDate: new Date("2028-02-29T00:00:00.000Z"),
      userId: other.id,
      categoryId: otherCategory.id,
    },
  });

  const app = buildApp({ owner: owner.id, other: other.id });
  const get = (url: string, token = "owner") =>
    supertest(app).get(url).set("Authorization", `Bearer ${token}`);
  const base = "/analytics/operations?currency=EUR";

  // Authentification et validation.
  assert.strictEqual(
    (
      await supertest(app).get(
        `${base}&from=2028-01-01&to=2028-01-31&groupBy=day`
      )
    ).status,
    401
  );
  for (const url of [
    `${base}&from=2028-02-30&to=2028-03-01&groupBy=day`,
    `${base}&from=2028-03-01&to=2028-02-01&groupBy=day`,
    `${base}&from=2028-01-01&to=2028-01-31&groupBy=hour`,
    `${base}&from=2028-01-01&to=2028-01-31&groupBy=category&splitBy=kind`,
    `${base}&from=2028-01-01&to=2028-01-31&groupBy=day&kind=ALL`,
    `${base}&from=2028-01-01&to=2028-01-31&groupBy=day&ownerId=1`,
    `/analytics/operations?currency=EURO&from=2028-01-01&to=2028-01-31&groupBy=day`,
    `/analytics/operations?from=2028-01-01&to=2028-01-31&groupBy=day`,
  ]) {
    assert.strictEqual((await get(url)).status, 422, url);
  }
  const tooLarge = await get(
    `${base}&from=2027-01-01&to=2028-01-02&groupBy=day`
  );
  assert.strictEqual(tooLarge.status, 422);
  assert.strictEqual(
    tooLarge.body.error.details.code,
    "ANALYTICS_RANGE_TOO_LARGE"
  );
  const tooManyPoints = await get(
    `${base}&from=2028-01-01&to=2028-12-31&groupBy=day&splitBy=kind`
  );
  assert.strictEqual(tooManyPoints.status, 422);
  assert.strictEqual(
    tooManyPoints.body.error.details.code,
    "ANALYTICS_RANGE_TOO_LARGE"
  );

  // Jours d'une fin février bissextile : zéros et centimes exacts.
  const days = await get(`${base}&from=2028-02-28&to=2028-03-01&groupBy=day`);
  assert.strictEqual(days.status, 200);
  assert.deepStrictEqual(
    days.body.data.buckets.map(
      (bucket: {
        key: string;
        expense: string;
        income: string;
        net: string;
      }) => [bucket.key, bucket.expense, bucket.income, bucket.net]
    ),
    [
      ["2028-02-28", "10.10", "0.00", "-10.10"],
      ["2028-02-29", "20.01", "0.00", "-20.01"],
      ["2028-03-01", "0.00", "100.00", "100.00"],
    ]
  );
  assert.ok(!("ownerId" in days.body.data));

  // Semaines ISO : le dimanche 5 mars reste dans la semaine du lundi 28 février.
  const weeks = await get(`${base}&from=2028-02-28&to=2028-03-06&groupBy=week`);
  assert.deepStrictEqual(
    weeks.body.data.buckets.map(
      (bucket: { key: string; expense: string; count: number }) => [
        bucket.key,
        bucket.expense,
        bucket.count,
      ]
    ),
    [
      ["2028-02-28", "35.66", 5],
      ["2028-03-06", "7.00", 1],
    ]
  );

  // Années : 31 décembre et devise USD exclus de la mauvaise année ou devise.
  const years = await get(`${base}&from=2027-01-01&to=2028-12-31&groupBy=year`);
  assert.deepStrictEqual(
    years.body.data.buckets.map((bucket: { key: string; expense: string }) => [
      bucket.key,
      bucket.expense,
    ]),
    [
      ["2027", "3.00"],
      ["2028", "42.66"],
    ]
  );

  // Catégories : libellés, couleurs, tri par volume, isolation du propriétaire.
  const categories = await get(
    `${base}&from=2028-01-01&to=2028-12-31&groupBy=category`
  );
  assert.deepStrictEqual(
    categories.body.data.buckets.map(
      (bucket: {
        key: string;
        label: string;
        color: string | null;
        net: string;
      }) => [bucket.key, bucket.label, bucket.color, bucket.net]
    ),
    [
      [String(food.id), "Alimentation", "#55AA22", "82.89"],
      [String(leisure.id), "Loisirs", null, "-25.55"],
    ]
  );

  // Ventilation mensuelle des seules dépenses par catégorie.
  const split = await get(
    `${base}&from=2028-02-01&to=2028-03-31&groupBy=month&splitBy=category&kind=DEPENSE`
  );
  assert.deepStrictEqual(
    split.body.data.buckets.map(
      (bucket: {
        key: string;
        expense: string;
        series: { label: string; expense: string }[];
      }) => [
        bucket.key,
        bucket.expense,
        bucket.series.map((serie) => [serie.label, serie.expense]),
      ]
    ),
    [
      [
        "2028-02",
        "30.11",
        [
          ["Loisirs", "20.00"],
          ["Alimentation", "10.11"],
        ],
      ],
      [
        "2028-03",
        "12.55",
        [
          ["Loisirs", "5.55"],
          ["Alimentation", "7.00"],
        ],
      ],
    ]
  );

  // Types : les deux sens, même sans opération.
  const kinds = await get(`${base}&from=2028-01-01&to=2028-01-31&groupBy=kind`);
  assert.deepStrictEqual(
    kinds.body.data.buckets.map((bucket: { key: string; count: number }) => [
      bucket.key,
      bucket.count,
    ]),
    [
      ["DEPENSE", 0],
      ["ENTREE", 0],
    ]
  );

  // L'autre compte ne voit que sa propre dépense.
  const otherView = await get(
    `${base}&from=2028-02-29&to=2028-02-29&groupBy=day`,
    "other"
  );
  assert.strictEqual(otherView.body.data.buckets[0].expense, "500.00");

  // Jour du passage à l'heure d'hiver à Paris, processus en Europe/Paris.
  process.env.TZ = "Europe/Paris";
  await prisma.oneOffOperationRecord.create({
    data: {
      title: "Heure d'hiver",
      amount: "12.34",
      currency: "EUR",
      type: TypeOperationEnum.DEPENSE,
      operationDate: new Date("2026-10-25T00:00:00.000Z"),
      userId: owner.id,
      categoryId: food.id,
    },
  });
  const dst = await get(`${base}&from=2026-10-24&to=2026-10-26&groupBy=day`);
  assert.deepStrictEqual(
    dst.body.data.buckets.map((bucket: { key: string; expense: string }) => [
      bucket.key,
      bucket.expense,
    ]),
    [
      ["2026-10-24", "0.00"],
      ["2026-10-25", "12.34"],
      ["2026-10-26", "0.00"],
    ]
  );

  const categoryUrl = "/operation-categories";
  const api = supertest(app);
  const postCategory = (body: Record<string, unknown>, token = "owner") =>
    api.post(categoryUrl).set("Authorization", `Bearer ${token}`).send(body);
  const putCategory = (id: number, body: Record<string, unknown>) =>
    api
      .put(`${categoryUrl}/${id}`)
      .set("Authorization", "Bearer owner")
      .send(body);
  const deleteCategory = (id: number) =>
    api.delete(`${categoryUrl}/${id}`).set("Authorization", "Bearer owner");
  const transport = (
    await postCategory({
      name: "Transport",
      icon: "solid:car",
      emoji: "🚗",
    }).expect(201)
  ).body.data;
  const fuel = (
    await postCategory({
      name: "Carburant",
      parentId: transport.id,
      icon: "solid:gas-pump",
      emoji: "⛽",
    }).expect(201)
  ).body.data;
  assert.deepStrictEqual(fuel, {
    id: fuel.id,
    name: "Carburant",
    color: null,
    icon: "solid:gas-pump",
    parentId: transport.id,
    emoji: "⛽",
  });
  assert.equal(transport.parentId, null);
  const transit = (
    await postCategory({
      name: "Transports en commun",
      parentId: transport.id,
      icon: "solid:bus",
    }).expect(201)
  ).body.data;
  await postCategory({ name: "Carburant", parentId: food.id }).expect(201);
  await postCategory({ name: "Carburant" }).expect(201);
  await postCategory({ name: "Carburant", parentId: transport.id }).expect(409);
  await postCategory({ name: "Transport" }).expect(409);
  await postCategory({ name: "Transport" }, "other").expect(201);
  await postCategory({ name: "Intrusion", parentId: otherCategory.id }).expect(
    404
  );
  await putCategory(fuel.id, {
    name: "Carburant",
    parentId: otherCategory.id,
  }).expect(404);
  await postCategory({ name: "Trop profond", parentId: fuel.id }).expect(422);
  await putCategory(transport.id, {
    name: "Transport",
    parentId: fuel.id,
  }).expect(422);
  await putCategory(transport.id, {
    name: "Transport",
    parentId: food.id,
  }).expect(422);
  await putCategory(transport.id, {
    name: "Transport",
    parentId: transport.id,
  }).expect(422);
  const protectedParent = await deleteCategory(transport.id).expect(409);
  assert.equal(protectedParent.body.error.details.code, "CATEGORY_IN_USE");

  for (const emoji of ["", " ", "test", "🚗🚲", "🚗\n", "🇫", "👩‍", 123]) {
    const rejected = await putCategory(fuel.id, {
      name: "Carburant",
      emoji,
    }).expect(422);
    assert.equal(rejected.body.error.details.code, "INVALID_CATEGORY_EMOJI");
  }
  for (const emoji of ["👩🏽‍⚕️", "🇫🇷"]) {
    const saved = await putCategory(fuel.id, {
      name: "Carburant",
      emoji,
    }).expect(200);
    assert.equal(saved.body.data.emoji, emoji);
    assert.equal(saved.body.data.icon, "solid:gas-pump");
    assert.equal(saved.body.data.parentId, transport.id);
  }
  const legacyUpdate = await putCategory(fuel.id, {
    name: "Carburant",
    color: "#123456",
  }).expect(200);
  assert.equal(legacyUpdate.body.data.emoji, "🇫🇷");
  assert.equal(legacyUpdate.body.data.icon, "solid:gas-pump");
  assert.equal(legacyUpdate.body.data.parentId, transport.id);
  const list = await get(`${categoryUrl}?limit=30`).expect(200);
  assert.deepStrictEqual(
    list.body.data.find((category: { id: number }) => category.id === fuel.id),
    legacyUpdate.body.data
  );

  const parallel = await Promise.all([
    postCategory({ name: "Entretien", parentId: transport.id }),
    postCategory({ name: "Entretien", parentId: transport.id }),
  ]);
  assert.deepStrictEqual(
    parallel.map(({ status }) => status).sort(),
    [201, 409]
  );
  const maintenance = parallel.find(({ status }) => status === 201)!.body.data;
  const renamed = await putCategory(maintenance.id, {
    name: "Entretien auto",
  }).expect(200);
  assert.equal(renamed.body.data.name, "Entretien auto");
  assert.equal(renamed.body.data.parentId, transport.id);
  const promoted = await putCategory(maintenance.id, {
    name: "Entretien auto",
    parentId: null,
  }).expect(200);
  assert.equal(promoted.body.data.parentId, null);
  await deleteCategory(maintenance.id).expect(204);

  const firstRoot = (await postCategory({ name: "Racine A" }).expect(201)).body
    .data;
  const secondRoot = (await postCategory({ name: "Racine B" }).expect(201)).body
    .data;
  const moves = await Promise.all([
    putCategory(firstRoot.id, {
      name: firstRoot.name,
      parentId: secondRoot.id,
    }),
    putCategory(secondRoot.id, {
      name: secondRoot.name,
      parentId: firstRoot.id,
    }),
  ]);
  assert.deepStrictEqual(moves.map(({ status }) => status).sort(), [200, 422]);

  // Both civil date bounds are included. Other accounts, kinds, currencies and
  // dates are excluded from both new views.
  await api
    .post("/operations")
    .set("Authorization", "Bearer owner")
    .send({
      title: "Plein de carburant",
      amount: "120.00",
      currency: "EUR",
      kind: "DEPENSE",
      operationDate: "2026-10-01",
      categoryId: fuel.id,
    })
    .expect(201);
  await prisma.oneOffOperationRecord.createMany({
    data: [
      ["2026-10-31", "50.00", "DEPENSE", transit.id, "EUR"],
      ["2026-10-20", "30.00", "DEPENSE", transport.id, "EUR"],
      ["2026-09-30", "1.00", "DEPENSE", fuel.id, "EUR"],
      ["2026-11-01", "1.00", "DEPENSE", transport.id, "EUR"],
      ["2026-10-03", "1.00", "ENTREE", transit.id, "EUR"],
      ["2026-10-03", "1.00", "DEPENSE", transit.id, "USD"],
    ].map(([date, amount, type, categoryId, currency]) => ({
      title: "Transport test",
      amount: String(amount),
      type: type as TypeOperationEnum,
      categoryId: Number(categoryId),
      currency: String(currency),
      userId: owner.id,
      operationDate: new Date(`${date}T00:00:00Z`),
    })),
  });
  await deleteCategory(fuel.id).expect(409);
  const transportQuery = `${base}&from=2026-10-01&to=2026-10-31&groupBy=category&kind=DEPENSE`;
  const overview = (
    await get(`${transportQuery}&categoryLevel=parent`).expect(200)
  ).body.data;
  assert.equal(overview.categoryLevel, "parent");
  const total = overview.buckets.find(
    (bucket: { key: string }) => bucket.key === String(transport.id)
  );
  assert.deepStrictEqual(total, {
    key: String(transport.id),
    label: "Transport",
    color: null,
    icon: "solid:car",
    emoji: "🚗",
    expense: "200.00",
    income: "0.00",
    net: "-200.00",
    count: 3,
  });
  const detailQuery = `${transportQuery}&categoryLevel=subcategory&parentCategoryId=${transport.id}`;
  const detail = (await get(detailQuery).expect(200)).body.data;
  assert.equal(detail.parentCategoryId, transport.id);
  assert.equal(detail.categoryLevel, "subcategory");
  assert.deepStrictEqual(detail.buckets, [
    {
      key: String(fuel.id),
      label: "Carburant",
      color: "#123456",
      icon: "solid:gas-pump",
      emoji: "🇫🇷",
      expense: "120.00",
      income: "0.00",
      net: "-120.00",
      count: 1,
    },
    {
      key: String(transit.id),
      label: "Transports en commun",
      color: null,
      icon: "solid:bus",
      emoji: null,
      expense: "50.00",
      income: "0.00",
      net: "-50.00",
      count: 1,
    },
    {
      key: "direct",
      label: "Sans sous-catégorie",
      color: null,
      icon: null,
      emoji: null,
      expense: "30.00",
      income: "0.00",
      net: "-30.00",
      count: 1,
    },
  ]);
  const legacy = (await get(transportQuery).expect(200)).body.data;
  assert.ok(!("categoryLevel" in legacy));
  assert.deepStrictEqual(
    legacy.buckets.find(
      (bucket: { key: string }) => bucket.key === String(fuel.id)
    ),
    {
      key: String(fuel.id),
      label: "Carburant",
      color: "#123456",
      expense: "120.00",
      income: "0.00",
      net: "-120.00",
      count: 1,
    }
  );
  await get(detailQuery, "other").expect(404);
  await get(
    `${transportQuery}&categoryLevel=subcategory&parentCategoryId=${fuel.id}`
  ).expect(404);
  await get(
    `${transportQuery}&categoryLevel=subcategory&parentCategoryId=2147483647`
  ).expect(404);
  for (const params of [
    `parentCategoryId=${transport.id}`,
    `categoryLevel=parent&parentCategoryId=${transport.id}`,
    "categoryLevel=subcategory",
    "categoryLevel=subcategory&parentCategoryId=2147483648",
    "categoryLevel=subcategory&parentCategoryId=0",
    "categoryLevel=grandchild",
    "categoryLevel=parent&splitBy=kind",
  ]) {
    await get(`${transportQuery}&${params}`).expect(422);
  }
  await get(
    `${transportQuery.replace(
      "groupBy=category",
      "groupBy=day"
    )}&categoryLevel=parent`
  ).expect(422);
  const tooWide = detailQuery.replace("2026-10-31", "2036-10-31");
  assert.equal(
    (await get(tooWide).expect(422)).body.error.details.code,
    "ANALYTICS_RANGE_TOO_LARGE"
  );

  const cleared = await putCategory(fuel.id, {
    name: "Carburant",
    emoji: null,
    icon: null,
  }).expect(200);
  assert.equal(cleared.body.data.emoji, null);
  assert.equal(cleared.body.data.icon, null);
  assert.equal(cleared.body.data.parentId, transport.id);
  const clearedDetail = (await get(detailQuery).expect(200)).body.data;
  assert.equal(clearedDetail.buckets[0].expense, "120.00");
  assert.equal(clearedDetail.buckets[0].emoji, null);
  assert.equal(clearedDetail.buckets[0].icon, null);

  // Le plan d'exécution de la requête réelle s'appuie sur un index du propriétaire.
  // Prisma nomme les colonnes d'EXPLAIN par position : f2 = table,
  // f4 = type d'accès, f6 = index retenu.
  const plan = await prisma.$queryRaw<Record<string, unknown>[]>(
    Prisma.sql`EXPLAIN ${analyticsSql(owner.id, {
      from: "2028-01-01",
      to: "2028-12-31",
      currency: "EUR",
      groupBy: "week",
      splitBy: "category",
      kind: "DEPENSE",
    })}`
  );
  const scan = plan.find((row) => row.f2 === "o");
  assert.ok(scan !== undefined, "operations table in plan");
  assert.ok(
    typeof scan.f6 === "string" &&
      scan.f6.startsWith("OneOffOperationRecord_userId"),
    `owner index used: ${String(scan.f6)}`
  );
  assert.notStrictEqual(scan.f4, "ALL", "no full table scan");

  await cleanDatabase();
  console.log("Operation analytics API tests passed");
};

run()
  .catch(async (error) => {
    console.error(error);
    await cleanDatabase();
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
