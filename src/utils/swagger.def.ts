import { savingsSchemas, swSavingsRouter } from "./savingsSwagger";
import { monthEndSchemas, swMonthEndRouter } from "./monthEndSwagger";
import { swReconciliationRouter, reconciliationSchemas } from "./reconciliationSwagger";
import { swRenewTokenRouter, swAdminRouter } from './../router';
import { ErrorCode } from "./errors/errorCode.error";
import { ErrorException } from "./errors/errorException.error";
import { ResSchemaSwg } from "./results/index";
import { errorSchemaSwg } from "./errors/index";
import { SchemaSwg } from "./validators/index";
import { APP_BASE_URL } from "../config/config";
import { swUserRouter } from "../routes/user";
import { swOperationFixeRouter } from '../routes/operationsFixes';
import { swNativeSessionRouter } from '../routes/nativeSession';
import { swOneOffOperationRouter } from '../routes/oneOffOperations';
import { swMonthlyEventRouter } from '../routes/monthlyEvents';
import { swFinancialGoalRouter } from '../routes/financialGoals';
import { swBudgetPeriodRouter } from '../routes/budgetPeriods';
import { swBudgetForecastRouter } from '../routes/budgetForecast';
import { swSavingsCapacityRouter } from '../routes/savingsCapacity';
import { swAnalyticsRouter } from '../routes/analytics';
import { swEventOccurrenceRouter } from '../routes/eventOccurrences';
import { fixedChargeDtoSchema, fixedIncomeDtoSchema } from './fixedChargeSwagger';

const swagger = {
  openapi: "3.0.0",
  info: {
    title: "MyHappyWallet API",
    version: "1.0.0",
    description: "The REST API MyHappyWallet",
  },
  basePath: APP_BASE_URL,
  servers: [
    {
      url: `http://localhost:4200${APP_BASE_URL}`,
      description: "Development server",
    },
    {
      url: `https://api.myhappywallet.andriacapai.com${APP_BASE_URL}`,
      description: "Production server",
    },
  ],
  tags: [
    {
      name: "Users",
      description:
        "Everything about Users (login, register, resetPassword and so on)",
    },
    {
      name: "OperationsFixe",
      description:
        "Everything about Operation Fixe (incomes, charges each month)",
    },
    {
      name: "Operations",
      description: "All Request about Operations (expenses, incomes)",
    },
    {
      name: "ResteAVivre",
      description: "All Request about ResteAVivre (disposable income)",
    },
    {
      name: "Evenements",
      description:
        "All Request about Evenements (Future Events scheduled in order to budget)",
    },
    {
      name: "Objectifs",
      description:
        "All Request about Objectifs (Goals targeted and budget to reach it)",
    },
    {
      name: "ResteAVivreFictif",
      description:
        "All Request about ResteAVivreFictif (fictive disposable income according to events and goals)",
    },
  ],
  paths: {
    ...swSavingsRouter,
    ...swMonthEndRouter,
    ...swReconciliationRouter,
    ...swAdminRouter,
    ...swUserRouter,
    ...swRenewTokenRouter,
    ...swNativeSessionRouter,
    ...swOperationFixeRouter,
    ...swOneOffOperationRouter,
    ...swMonthlyEventRouter,
    ...swFinancialGoalRouter,
    ...swBudgetPeriodRouter,
    ...swBudgetForecastRouter,
    ...swSavingsCapacityRouter,
    ...swAnalyticsRouter,
    ...swEventOccurrenceRouter
  },
  components: {
    parameters: {
      PaginationLimit: {
        name: "limit",
        in: "query",
        required: false,
        description: "Number of collection items to return (default 50, maximum 100)",
        schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
      },
      PaginationCursor: {
        name: "cursor",
        in: "query",
        required: false,
        description: "Opaque cursor returned by the previous page",
        schema: { type: "string", maxLength: 2048 },
      },
    },
    schemas: {
      ...savingsSchemas,
      ...monthEndSchemas,
      ...reconciliationSchemas,
      PaginationMeta: {
        type: "object",
        required: ["limit", "hasNext", "nextCursor"],
        additionalProperties: false,
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 100 },
          hasNext: { type: "boolean" },
          nextCursor: { type: "string", nullable: true },
        },
      },
      Register: SchemaSwg.register,
      Login: SchemaSwg.login,
      Email: SchemaSwg.email,
      ResetPassword: SchemaSwg.email,
      NewPassword: SchemaSwg.newpassword,
      ErrorResponse: errorSchemaSwg,
      SuccessResponse: ResSchemaSwg.success,
      AuthResponse: ResSchemaSwg.resAuth,
      RenewAccessToken: SchemaSwg.renewAccessToken,
      ListeOperationFixeResponse:ResSchemaSwg.arrayOperationFixe,
      ListeChargeResponse:ResSchemaSwg.arrayCharge,
      ListeRevenuResponse:ResSchemaSwg.arrayRevenu,
      Charge:SchemaSwg.charge,
      FixedCharge: fixedChargeDtoSchema,
      FixedIncome: fixedIncomeDtoSchema,
      Revenu:SchemaSwg.revenu,
      DeleteEmailAccount:SchemaSwg.deleteEmail,
      NativeRefreshSession:SchemaSwg.nativeRefreshSession,
      OperationCategory: {
        ...fixedChargeDtoSchema.properties.category,
        nullable: false,
        required: ["id", "name", "color", "icon", "parentId", "emoji"],
        properties: {
          ...fixedChargeDtoSchema.properties.category.properties,
          parentId: { type: "integer", nullable: true, minimum: 1 },
          emoji: { type: "string", nullable: true, example: "👩🏽‍⚕️" },
        },
        additionalProperties: false,
        description: "Personal category. fixedKind is CHARGE/REVENU for specialized defaults; omitted or null means compatible with both fixed kinds.",
      },
      OperationCategoryInput: {
        type: "object",
        required: ["name"],
        additionalProperties: false,
        properties: {
          name: { type: "string", minLength: 2, maxLength: 50 },
          color: {
            type: "string",
            nullable: true,
            pattern: "^#[0-9A-Fa-f]{6}$",
          },
          parentId: {
            type: "integer",
            nullable: true,
            minimum: 1,
            maximum: 2147483647,
            description: "ID of a root category owned by the caller. Omit on PUT to keep the current parent. Send null to move the category to the root.",
          },
          emoji: {
            type: "string",
            nullable: true,
            example: "👩🏽‍⚕️",
            description: "A single Unicode emoji. Omit on PUT to keep the current emoji. Send null to remove it. Invalid values return 422 INVALID_CATEGORY_EMOJI.",
          },
          icon: {
            type: "string",
            nullable: true,
            maxLength: 64,
            pattern: "^(solid|regular):[a-z0-9-]+$",
            example: "solid:utensils",
            description:
              "Font Awesome 6 Free icon allowed on Web and mobile. Omit on PUT to keep the current icon. Send null to remove it. Display the emoji first when present. Invalid values return 422 INVALID_CATEGORY_ICON.",
          },
        },
      },
      OneOffOperationInput: {
        type: "object",
        required: [
          "title",
          "amount",
          "currency",
          "kind",
          "operationDate",
          "categoryId",
        ],
        additionalProperties: false,
        properties: {
          title: { type: "string", minLength: 2, maxLength: 50 },
          amount: {
            oneOf: [
              { type: "number", minimum: 0.01, maximum: 99999999.99 },
              { type: "string", pattern: "^(0|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$" },
            ],
          },
          currency: { type: "string", minLength: 3, maxLength: 3 },
          kind: { type: "string", enum: ["DEPENSE", "ENTREE"] },
          operationDate: { type: "string", format: "date" },
          categoryId: { type: "integer", minimum: 1 },
          reconciliation: {
            type: "object", additionalProperties: false, required: ["occurrenceId", "expectedOccurrenceId"],
            description: "Optional atomic assignment on POST/PUT, usable by calendar and operations forms. Omitted on PUT: preserve current link. Null occurrenceId: unlink. Expected previous ID prevents lost reassignments. Failure rolls back payment and assignment.",
            properties: { occurrenceId: { type: "integer", minimum: 1, maximum: 2147483647, nullable: true }, expectedOccurrenceId: { type: "integer", minimum: 1, maximum: 2147483647, nullable: true } },
          },
        },
      },
      MonthlyEventInput: {
        type: "object",
        required: ["title", "amount", "currency", "kind", "startDate", "recurrence"],
        additionalProperties: false,
        properties: {
          status: { type: "string", enum: ["CONFIRME", "POTENTIEL"], description: "Defaults to CONFIRME on create; preserved on PUT when omitted. Use the confirmation endpoint for a transition." },
          title: { type: "string", minLength: 2, maxLength: 50 },
          amount: { oneOf: [{ type: "number", minimum: 0.01, maximum: 99999999.99 }, { type: "string", pattern: "^(0|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$" }] },
          currency: { type: "string", minLength: 3, maxLength: 3 },
          kind: { type: "string", enum: ["DEPENSE", "ENTREE"] },
          startDate: { type: "string", format: "date" },
          recurrence: { type: "string", enum: ["AUCUNE", "MENSUELLE", "HEBDOMADAIRE", "TRIMESTRIELLE", "ANNUELLE"] },
          endDate: { type: "string", format: "date", nullable: true },
        },
      },
      FinancialGoalInput: {
        type: "object",
        required: ["title", "targetAmount", "currency"],
        additionalProperties: false,
        properties: {
          title: { type: "string", minLength: 2, maxLength: 50 },
          targetAmount: { oneOf: [{ type: "number", minimum: 0.01, maximum: 99999999.99 }, { type: "string", pattern: "^(0|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$" }] },
          savedAmount: { oneOf: [{ type: "number", minimum: 0, maximum: 99999999.99 }, { type: "string", pattern: "^(0|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$" }] },
          monthlyContribution: { oneOf: [{ type: "number", minimum: 0, maximum: 99999999.99 }, { type: "string", pattern: "^(0|[1-9]\\d{0,7})(?:\\.\\d{1,2})?$" }] },
          currency: { type: "string", minLength: 3, maxLength: 3 },
          targetDate: { type: "string", format: "date", nullable: true },
        },
      },
      FinancialGoal: {
        type: "object",
        properties: {
          id: { type: "integer" },
          savingsAccountId: { type: "integer", minimum: 1, description: "Only present for a linked goal; savedAmount is derived from this account balance." },
          title: { type: "string" },
          targetAmount: { type: "string", example: "1200.00" },
          savedAmount: { type: "string", example: "300.00" },
          monthlyContribution: { type: "string", example: "150.00" },
          currency: { type: "string", example: "EUR" },
          targetDate: { type: "string", format: "date", nullable: true },
          forecast: {
            type: "object",
            properties: {
              referenceMonth: { type: "string", example: "2026-10" },
              status: { type: "string", enum: ["REACHED", "NO_DEADLINE", "ON_TRACK", "BEHIND", "MISSED"] },
              remainingAmount: { type: "string", example: "900.00" },
              contributionsNeeded: { type: "integer", nullable: true },
              estimatedReachMonth: { type: "string", nullable: true, example: "2027-04" },
              requiredMonthlyContribution: { type: "string", nullable: true },
            },
          },
        },
      }
    },
    responses: {
      UnauthorizedError401: {
        description: new ErrorException(
          ErrorCode.Unauthorized,
          "Access token is missing or invalid"
        ).message,
      },
    },
    securitySchemes: {
      resetPsswdToken: {
        type: "apiKey",
        in: "cookie",
        name: "reset_token_password",
      },
      accessToken_auth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
      refreshToken: {
        type: "apiKey",
        in: "cookie",
        name: "refresh_token",
      },
      userId: {
        type: "apiKey",
        in: "cookie",
        name: "id_user",
      },
    },
  },
};
export default swagger;
