import { and, asc, eq, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { DemoResetResponse } from "../contracts";
import type { Database } from "../db";
import { clients, countries, employees, users } from "../db/schema";
import { resetDemoData } from "../db/seed";
import { isSupportedCurrency, MAX_AMOUNT_CENTS } from "../domain/countryRules";
import {
  AUTH_COOKIE_NAME,
  authCookieOptions,
  clientScopeOf,
  requireAuth,
  requireRole,
  signAuthToken,
} from "../http/auth";
import { AppError, asyncHandler } from "../http/errors";

const uuidSchema = z.string().uuid();

const createCountrySchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Country code must be a 2-letter ISO code"),
  name: z.string().trim().min(1).max(100),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code")
    .refine(isSupportedCurrency, {
      message:
        "Only currencies with 2 decimal places are supported (amounts are stored in cents)",
    }),
});

const createClientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Country code must be a 2-letter ISO code"),
  payDay: z.number().int().min(1).max(28),
});

const updateClientSchema = createClientSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

const createEmployeeSchema = z.object({
  clientId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().toLowerCase(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, "Country code must be a 2-letter ISO code"),
  // Optional: the employee is always paid in their country's currency. If sent,
  // it must match (kept so older clients that send it keep working).
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code")
    .optional(),
  monthlyGrossCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS),
  active: z.boolean().optional(),
});

const updateEmployeeSchema = createEmployeeSchema
  .omit({ clientId: true })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

/**
 * Resolves the currency an employee is paid in: always the currency of their
 * country. A different `requested` currency is a client error.
 */
async function resolveEmployeeCurrency(
  db: Database,
  countryCode: string,
  requested: string | undefined,
): Promise<string> {
  const [country] = await db
    .select({ currency: countries.currency })
    .from(countries)
    .where(eq(countries.code, countryCode));
  if (!country) {
    throw new AppError(
      400,
      "INVALID_REFERENCE",
      `Unknown country "${countryCode}"`,
    );
  }
  if (requested !== undefined && requested !== country.currency) {
    throw new AppError(
      400,
      "CURRENCY_MISMATCH",
      `Employees in ${countryCode} are paid in ${country.currency}, not ${requested}`,
    );
  }
  return country.currency;
}

function parseUuid(raw: string, label: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(400, "INVALID_ID", `Invalid ${label} UUID`);
  }
  return parsed.data;
}

export function createAdminRouter(db: Database): Router {
  const router = Router();
  const auth = requireAuth(db);

  router.get(
    "/countries",
    auth,
    asyncHandler(async (_req, res) => {
      const rows = await db
        .select()
        .from(countries)
        .orderBy(asc(countries.code));
      res.json({ countries: rows });
    }),
  );

  router.post(
    "/countries",
    auth,
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const body = createCountrySchema.parse(req.body);
      const [created] = await db.insert(countries).values(body).returning();
      res.status(201).json({ country: created });
    }),
  );

  router.get(
    "/clients",
    auth,
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const scopeClientId = clientScopeOf(user);
      const rows = scopeClientId
          ? await db
              .select()
              .from(clients)
              .where(eq(clients.id, scopeClientId))
              .orderBy(asc(clients.name))
          : await db.select().from(clients).orderBy(asc(clients.name));

      res.json({ clients: rows });
    }),
  );

  router.post(
    "/clients",
    auth,
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const body = createClientSchema.parse(req.body);
      const [created] = await db.insert(clients).values(body).returning();
      res.status(201).json({ client: created });
    }),
  );

  router.patch(
    "/clients/:id",
    auth,
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const id = parseUuid(req.params.id ?? "", "client");
      const body = updateClientSchema.parse(req.body);

      const [updated] = await db
        .update(clients)
        .set(body)
        .where(eq(clients.id, id))
        .returning();

      if (!updated) {
        throw new AppError(404, "NOT_FOUND", "Client not found");
      }

      res.json({ client: updated });
    }),
  );

  router.get(
    "/employees",
    auth,
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const rawClientId =
        typeof req.query.clientId === "string" ? req.query.clientId : undefined;
      const requestedClientId = rawClientId
        ? parseUuid(rawClientId, "clientId")
        : undefined;

      const conditions: SQL[] = [];

      const scopeClientId = clientScopeOf(user);
      if (scopeClientId) {
        if (requestedClientId && requestedClientId !== scopeClientId) {
          throw new AppError(404, "NOT_FOUND", "Client not found");
        }
        conditions.push(eq(employees.clientId, scopeClientId));
      } else if (requestedClientId) {
        conditions.push(eq(employees.clientId, requestedClientId));
      }

      const rows = await db
        .select()
        .from(employees)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(asc(employees.name));

      res.json({ employees: rows });
    }),
  );

  router.post(
    "/employees",
    auth,
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const body = createEmployeeSchema.parse(req.body);
      const currency = await resolveEmployeeCurrency(
        db,
        body.countryCode,
        body.currency,
      );
      const [created] = await db
        .insert(employees)
        .values({ ...body, currency })
        .returning();
      res.status(201).json({ employee: created });
    }),
  );

  router.patch(
    "/employees/:id",
    auth,
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const id = parseUuid(req.params.id ?? "", "employee");
      const body = updateEmployeeSchema.parse(req.body);

      let currency: string | undefined;
      if (body.countryCode !== undefined || body.currency !== undefined) {
        const [existing] = await db
          .select({ countryCode: employees.countryCode })
          .from(employees)
          .where(eq(employees.id, id));
        if (!existing) {
          throw new AppError(404, "NOT_FOUND", "Employee not found");
        }
        currency = await resolveEmployeeCurrency(
          db,
          body.countryCode ?? existing.countryCode,
          body.currency,
        );
      }

      const [updated] = await db
        .update(employees)
        .set({ ...body, ...(currency !== undefined ? { currency } : {}) })
        .where(eq(employees.id, id))
        .returning();

      if (!updated) {
        throw new AppError(404, "NOT_FOUND", "Employee not found");
      }

      res.json({ employee: updated });
    }),
  );

  // Public demo: puts the seeded demo data back (admin only). Everything a
  // visitor created or changed is deleted.
  router.post(
    "/admin/demo-reset",
    auth,
    requireRole("admin"),
    asyncHandler(async (req, res) => {
      const actor = req.user!;
      const summary = await resetDemoData(db);
      console.log(`Demo data reset by ${actor.email}:`, summary);

      // Users are recreated, so refresh the caller's session cookie from the
      // reseeded row with the same email.
      const [freshUser] = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          clientId: users.clientId,
        })
        .from(users)
        .where(eq(users.email, actor.email));
      if (freshUser) {
        res.cookie(AUTH_COOKIE_NAME, signAuthToken(freshUser), authCookieOptions());
      }

      res.json({ summary } satisfies DemoResetResponse);
    }),
  );

  return router;
}
