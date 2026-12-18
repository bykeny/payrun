import { and, asc, eq, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { Database } from "../db";
import { clients, countries, employees } from "../db/schema";
import { requireAuth, requireRole } from "../http/auth";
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
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code"),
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
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code"),
  monthlyGrossCents: z.number().int().min(0),
  active: z.boolean().optional(),
});

const updateEmployeeSchema = createEmployeeSchema
  .omit({ clientId: true })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided",
  });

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
      const rows =
        user.role === "client_approver" && user.clientId
          ? await db
              .select()
              .from(clients)
              .where(eq(clients.id, user.clientId))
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

      if (user.role === "client_approver") {
        if (requestedClientId && requestedClientId !== user.clientId) {
          throw new AppError(404, "NOT_FOUND", "Client not found");
        }
        if (user.clientId) {
          conditions.push(eq(employees.clientId, user.clientId));
        }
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
      const [created] = await db.insert(employees).values(body).returning();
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

      const [updated] = await db
        .update(employees)
        .set(body)
        .where(eq(employees.id, id))
        .returning();

      if (!updated) {
        throw new AppError(404, "NOT_FOUND", "Employee not found");
      }

      res.json({ employee: updated });
    }),
  );

  return router;
}
