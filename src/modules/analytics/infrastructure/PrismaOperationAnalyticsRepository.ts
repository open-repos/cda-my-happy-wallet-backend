import { Prisma, PrismaClient } from "@prisma/client";
import { OperationAnalyticsRepository } from "../application/OperationAnalyticsUseCases";
import {
  AnalyticsCategory,
  AnalyticsGroupBy,
  AnalyticsQuery,
  AnalyticsRow,
  AnalyticsSplitBy,
  OperationAnalyticsError,
  OperationKind,
} from "../domain";

type DecimalValue = { toFixed(fractionDigits: number): string };

const centsOf = (value: DecimalValue): number => {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(value.toFixed(2));
  if (match == null) throw new Error("INVALID_PERSISTED_AMOUNT");
  const magnitude = Number(match[2]) * 100 + Number(match[3]);
  const signed = match[1] === "-" ? -magnitude : magnitude;
  if (!Number.isSafeInteger(signed))
    throw new Error("INVALID_PERSISTED_AMOUNT");
  return signed;
};

/**
 * Expressions SQL fixes par dimension : aucune valeur de requête n'est
 * interpolée dans le SQL brut. Les semaines ISO sont libellées par leur lundi
 * (`WEEKDAY` vaut 0 le lundi).
 */
const DIMENSION_SQL: Record<AnalyticsGroupBy | AnalyticsSplitBy, Prisma.Sql> = {
  day: Prisma.sql`DATE_FORMAT(o.operationDate, '%Y-%m-%d')`,
  week: Prisma.sql`DATE_FORMAT(DATE_SUB(o.operationDate, INTERVAL WEEKDAY(o.operationDate) DAY), '%Y-%m-%d')`,
  month: Prisma.sql`DATE_FORMAT(o.operationDate, '%Y-%m')`,
  year: Prisma.sql`DATE_FORMAT(o.operationDate, '%Y')`,
  category: Prisma.sql`CAST(o.categoryId AS CHAR)`,
  kind: Prisma.sql`CAST(o.type AS CHAR)`,
};

/** Requête d'agrégat, exposée pour vérifier son plan d'exécution en test. */
export const analyticsSql = (
  ownerId: number,
  query: AnalyticsQuery
): Prisma.Sql => {
  const level = query.categoryLevel;
  const categoryJoin =
    level === undefined
      ? Prisma.empty
      : Prisma.sql`JOIN OperationCategory c ON c.id = o.categoryId AND c.userId = o.userId`;
  const detailFilter =
    level === "subcategory"
      ? Prisma.sql`AND (c.id = ${query.parentCategoryId} OR c.parentId = ${query.parentCategoryId})`
      : Prisma.empty;
  const bucket =
    level === "parent"
      ? Prisma.sql`CAST(COALESCE(c.parentId, c.id) AS CHAR)`
      : level === "subcategory"
      ? Prisma.sql`CASE WHEN c.parentId IS NULL THEN 'direct' ELSE CAST(c.id AS CHAR) END`
      : DIMENSION_SQL[query.groupBy];
  const series =
    query.splitBy === null ? Prisma.sql`NULL` : DIMENSION_SQL[query.splitBy];
  const kindFilter =
    query.kind === null ? Prisma.empty : Prisma.sql`AND o.type = ${query.kind}`;
  // Index (userId, currency, operationDate, id) : balayage borné à la période.
  return Prisma.sql`
      SELECT ${bucket} AS bucket, ${series} AS series, o.type AS kind,
             SUM(o.amount) AS total, COUNT(*) AS operations
      FROM OneOffOperationRecord o
      ${categoryJoin}
      WHERE o.userId = ${ownerId}
        AND o.currency = ${query.currency}
        AND o.operationDate >= STR_TO_DATE(${query.from}, '%Y-%m-%d')
        AND o.operationDate <= STR_TO_DATE(${query.to}, '%Y-%m-%d')
        ${kindFilter}
        ${detailFilter}
      GROUP BY bucket, series, kind
    `;
};

export class PrismaOperationAnalyticsRepository
  implements OperationAnalyticsRepository
{
  public constructor(private readonly prisma: PrismaClient) {}

  public async aggregate(
    ownerId: number,
    query: AnalyticsQuery
  ): Promise<AnalyticsRow[]> {
    const aggregateOperations = (db: Prisma.TransactionClient) =>
      db.$queryRaw<
        {
          bucket: string;
          series: string | null;
          kind: OperationKind;
          total: DecimalValue;
          operations: bigint | number;
        }[]
      >(analyticsSql(ownerId, query));
    const rows =
      query.categoryLevel === "subcategory"
        ? await this.prisma.$transaction(
            async (tx) => {
              const parent = await tx.operationCategory.findFirst({
                where: {
                  userId: ownerId,
                  id: query.parentCategoryId,
                  parentId: null,
                },
                select: { id: true },
              });
              if (parent === null)
                throw new OperationAnalyticsError("ANALYTICS_PARENT_NOT_FOUND");
              return aggregateOperations(tx);
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
          )
        : await aggregateOperations(this.prisma);
    const ordinary = rows.map((row) => ({
      bucket: row.bucket,
      series: row.series,
      kind: row.kind,
      cents: centsOf(row.total),
      count: Number(row.operations),
    }));
    if (query.kind === "DEPENSE" || query.categoryLevel !== undefined)
      return ordinary;
    // Same indexed date range; no transfer is ever treated as income/spending here.
    const dimensions = {
      ...DIMENSION_SQL,
      category: Prisma.sql`'0'`,
      kind: Prisma.sql`'ENTREE'`,
    };
    const bucket = dimensions[query.groupBy];
    const series =
      query.splitBy === null ? Prisma.sql`NULL` : dimensions[query.splitBy];
    const exceptional = await this.prisma.$queryRaw<
      {
        bucket: string;
        series: string | null;
        total: Prisma.Decimal;
        operations: bigint;
      }[]
    >(Prisma.sql`
      SELECT ${bucket} AS bucket, ${series} AS series,
        SUM(o.exceptionalIncomeMinorUnits) AS total, COUNT(*) AS operations
      FROM MonthEndDecision o
      WHERE o.userId = ${ownerId} AND o.currency = ${query.currency}
        AND o.operationDate >= STR_TO_DATE(${query.from}, '%Y-%m-%d')
        AND o.operationDate <= STR_TO_DATE(${query.to}, '%Y-%m-%d')
        AND o.exceptionalIncomeMinorUnits > 0
      GROUP BY bucket, series
    `);
    return [
      ...ordinary,
      ...exceptional.map((row) => ({
        bucket: row.bucket,
        series: row.series,
        kind: "ENTREE" as const,
        cents: Number(row.total),
        count: Number(row.operations),
      })),
    ];
  }

  public async categories(
    ownerId: number,
    ids: readonly number[]
  ): Promise<AnalyticsCategory[]> {
    const rows = await this.prisma.operationCategory.findMany({
      where: { userId: ownerId, id: { in: [...ids] } },
      select: { id: true, name: true, color: true, icon: true, emoji: true },
    });
    return [
      ...rows,
      ...(ids.includes(0)
        ? [{ id: 0, name: "Entrée exceptionnelle", color: null }]
        : []),
    ];
  }
}
