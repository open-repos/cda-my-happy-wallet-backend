import assert from "assert";
import { readFileSync } from "fs";
import { PrismaClient } from "@prisma/client";

import { isCategoryIcon } from "../../../src/modules/operations/domain";
import { UserRepo } from "../../../src/modules/user/userRepo";
import { FakeMailer } from "../../fakes/FakeMailer";

const databaseUrl = process.env.DATABASE_URL || "";

if (
  !databaseUrl.includes("myhappywallet_test") ||
  !databaseUrl.includes("my-happy-wallet-mysql-test")
) {
  throw new Error(
    "Operation schema tests require the disposable myhappywallet_test database."
  );
}

const prisma = new PrismaClient();

const hasPrismaCode = (error: unknown, code: string): boolean => {
  return (
    typeof error === "object" &&
    error != null &&
    "code" in error &&
    (error as { code?: string }).code === code
  );
};

const createUser = async (email: string) => {
  return new UserRepo(prisma, new FakeMailer()).create({
    email,
    password: "hashed-password",
    firstname: "Schema",
    lastname: "Test",
    confirmpassword: "hashed-password",
  });
};

async function cleanDatabase() {
  await prisma.oneOffOperationRecord.deleteMany();
  await prisma.operationCategory.deleteMany({
    where: { parentId: { not: null } },
  });
  await prisma.operationCategory.deleteMany();
  await prisma.utilisateur.deleteMany();
}

const catalogue = [
  [
    "Logement",
    "house",
    [
      ["Loyer", "key"],
      ["Électricité", "bolt"],
      ["Eau", "droplet"],
      ["Assurance habitation", "house-chimney"],
    ],
  ],
  [
    "Alimentation",
    "utensils",
    [
      ["Courses", "cart-shopping"],
      ["Restaurants", "burger"],
      ["Livraisons", "motorcycle"],
    ],
  ],
  [
    "Transport",
    "car",
    [
      ["Carburant", "gas-pump"],
      ["Transports en commun", "bus"],
      ["Assurance auto", "shield-halved"],
      ["Entretien", "screwdriver-wrench"],
    ],
  ],
  [
    "Santé",
    "heart-pulse",
    [
      ["Consultations", "stethoscope"],
      ["Pharmacie", "pills"],
      ["Mutuelle", "shield-heart"],
    ],
  ],
  [
    "Loisirs",
    "film",
    [
      ["Sorties", "ticket"],
      ["Sport", "dumbbell"],
      ["Abonnements", "repeat"],
      ["Vacances", "umbrella-beach"],
    ],
  ],
  [
    "Revenus",
    "wallet",
    [
      ["Salaire", "money-check-dollar"],
      ["Primes", "gift"],
      ["Remboursements", "money-bill-transfer"],
    ],
  ],
] as const;

async function assertCatalogue(owner: number, hasCustomFood = false) {
  const categories = await prisma.operationCategory.findMany({
    where: { userId: owner },
  });
  for (const [name, icon, children] of catalogue) {
    const roots = categories.filter(
      (entry) => entry.parentId === null && entry.name === name
    );
    assert.equal(roots.length, 1, name);
    assert.equal(
      roots[0].icon,
      hasCustomFood && name === "Alimentation"
        ? "regular:heart"
        : `solid:${icon}`
    );
    assert.ok(isCategoryIcon(`solid:${icon}`));
    const actualChildren = categories.filter(
      ({ parentId }) => parentId === roots[0].id
    );
    assert.equal(actualChildren.length, children.length, name);
    for (const [child, childIcon] of children) {
      assert.equal(
        actualChildren.find((entry) => entry.name === child)?.icon,
        `solid:${childIcon}`,
        child
      );
      assert.ok(isCategoryIcon(`solid:${childIcon}`));
    }
  }
}

async function verifyBackfill() {
  const [custom, empty] = await Promise.all(
    ["catalogue-custom@example.test", "catalogue-empty@example.test"].map(
      (email) =>
        prisma.utilisateur.create({
          data: {
            email,
            firstname: "Catalogue",
            lastname: "Test",
            password: "hashed-password",
          },
        })
    )
  );
  const food = await prisma.operationCategory.create({
    data: {
      name: "Alimentation",
      userId: custom.id,
      color: "#123456",
      icon: "regular:heart",
    },
  });
  const historicalCategory = await prisma.operationCategory.create({
    data: { name: "Courses", userId: custom.id, color: "#ABCDEF" },
  });
  const historicalOperation = await prisma.oneOffOperationRecord.create({
    data: {
      title: "Courses historiques",
      userId: custom.id,
      categoryId: historicalCategory.id,
      amount: "12.34",
      type: "DEPENSE",
      currency: "EUR",
      operationDate: new Date("2026-10-01T00:00:00Z"),
    },
  });
  // Re-run the exact data phase to exercise catalogue retries with pre-upgrade
  // account shapes. migrate deploy tests the DDL and data phase together.
  const sql = readFileSync(
    "src/database/migrations/20261226090000_operation_subcategories/migration.sql",
    "utf8"
  );
  const statements = sql
    .split("START TRANSACTION;")[1]
    .split("COMMIT;")[0]
    .replace(/^--.*$/gm, "")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (let attempt = 0; attempt < 2; attempt++) {
    await prisma.$transaction(async (tx) => {
      for (const statement of statements) await tx.$executeRawUnsafe(statement);
    });
  }

  await assertCatalogue(empty.id);
  await assertCatalogue(custom.id, true);
  assert.deepStrictEqual(
    await prisma.operationCategory.findUnique({ where: { id: food.id } }),
    food
  );
  assert.deepStrictEqual(
    await prisma.operationCategory.findUnique({
      where: { id: historicalCategory.id },
    }),
    historicalCategory
  );
  assert.notEqual(
    (
      await prisma.operationCategory.findFirstOrThrow({
        where: { userId: custom.id, name: "Courses", parentId: food.id },
      })
    ).id,
    historicalCategory.id
  );
  const operation = await prisma.oneOffOperationRecord.findUniqueOrThrow({
    where: { id: historicalOperation.id },
  });
  assert.equal(operation.categoryId, historicalCategory.id);
  assert.equal(operation.amount.toFixed(2), "12.34");
}

async function run() {
  await cleanDatabase();

  const templates = await prisma.operationCategoryTemplate.findMany({
    orderBy: { sortOrder: "asc" },
  });
  assert.deepStrictEqual(
    templates
      .filter(
        (template) => template.fixedKind === null && template.parentId === null
      )
      .map((template) => template.code),
    [
      "ALIMENTATION",
      "LOISIR",
      "IMPREVU",
      "AUTRES",
      "TRANSPORT",
      "LOISIRS",
      "REVENUS",
    ]
  );

  assert.strictEqual(
    templates.filter((template) => template.fixedKind === "CHARGE").length,
    12
  );
  assert.strictEqual(
    templates.filter((template) => template.fixedKind === "REVENU").length,
    8
  );

  await verifyBackfill();
  const registrations = await Promise.allSettled([
    createUser("schema-owner@example.test"),
    createUser("schema-owner@example.test"),
  ]);
  assert.equal(
    registrations.filter((result) => result.status === "fulfilled").length,
    1
  );
  const rejected = registrations.find(
    (result) => result.status === "rejected"
  )!;
  assert.ok(hasPrismaCode(rejected.reason, "P2002"));
  const firstUser = await prisma.utilisateur.findUniqueOrThrow({
    where: { email: "schema-owner@example.test" },
  });
  await assertCatalogue(firstUser.id);
  const secondUser = await createUser("schema-other@example.test");
  const firstCategories = await prisma.operationCategory.findMany({
    where: { userId: firstUser.id },
    orderBy: { name: "asc" },
  });

  assert.strictEqual(firstCategories.length, templates.length);
  assert.ok(firstCategories.every((category) => category.templateId != null));

  const category = await prisma.operationCategory.update({
    where: {
      id: firstCategories.find((category) => category.name === "Autres")!.id,
    },
    data: { color: "#EA7C69", name: "Courses" },
  });
  assert.strictEqual(category.name, "Courses");
  assert.strictEqual(category.color, "#EA7C69");

  const operation = await prisma.oneOffOperationRecord.create({
    data: {
      title: "Courses semaine",
      amount: "42.50",
      currency: "EUR",
      type: "DEPENSE",
      operationDate: new Date("2026-08-09T00:00:00.000Z"),
      userId: firstUser.id,
      categoryId: category.id,
    },
  });

  assert.strictEqual(String(operation.amount), "42.5");

  await assert.rejects(
    () =>
      prisma.oneOffOperationRecord.create({
        data: {
          title: "Categorie etrangere",
          amount: "10.00",
          currency: "EUR",
          type: "DEPENSE",
          operationDate: new Date("2026-08-09T00:00:00.000Z"),
          userId: secondUser.id,
          categoryId: category.id,
        },
      }),
    (error: unknown) => hasPrismaCode(error, "P2003")
  );

  await assert.rejects(
    () => prisma.operationCategory.delete({ where: { id: category.id } }),
    (error: unknown) => hasPrismaCode(error, "P2003")
  );

  await prisma.oneOffOperationRecord.delete({ where: { id: operation.id } });
  await prisma.operationCategory.delete({ where: { id: category.id } });

  const fuel = await prisma.operationCategory.findFirstOrThrow({
    where: { userId: firstUser.id, name: "Carburant" },
  });
  await prisma.operationCategory.delete({ where: { id: fuel.id } });
  const userRepo = new UserRepo(prisma, new FakeMailer());
  await userRepo.getUserByEmail(firstUser.email);
  assert.equal(
    await prisma.operationCategory.count({
      where: { userId: firstUser.id, name: "Carburant" },
    }),
    0
  );

  // The actual account-deletion path removes descendants even when used.
  const salary = await prisma.operationCategory.findFirstOrThrow({
    where: { userId: firstUser.id, name: "Salaire" },
  });
  await prisma.oneOffOperationRecord.create({
    data: {
      title: "Salaire",
      amount: "10.00",
      currency: "EUR",
      type: "ENTREE",
      operationDate: new Date("2026-10-01T00:00:00Z"),
      userId: firstUser.id,
      categoryId: salary.id,
    },
  });
  assert.equal((await userRepo.delete(firstUser.email, firstUser.id)).count, 1);
  assert.equal(
    await prisma.operationCategory.count({ where: { userId: firstUser.id } }),
    0
  );
}

run()
  .finally(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  })
  .catch((error) => {
    throw error;
  });
