import { asc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { DemoUsersResponse, UserResponse } from "../contracts";
import type { Database } from "../db";
import { clients, users } from "../db/schema";
import {
  AUTH_COOKIE_NAME,
  authCookieOptions,
  requireAuth,
  signAuthToken,
} from "../http/auth";
import { AppError, asyncHandler } from "../http/errors";

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
});

export function createAuthRouter(db: Database): Router {
  const router = Router();

  router.get(
    "/demo-users",
    asyncHandler(async (_req, res) => {
      const rows = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          clientId: users.clientId,
          clientName: clients.name,
        })
        .from(users)
        .leftJoin(clients, eq(users.clientId, clients.id))
        .orderBy(asc(users.role), asc(users.email));

      res.json({ demoOnly: true, users: rows } satisfies DemoUsersResponse);
    }),
  );

  router.post(
    "/login",
    asyncHandler(async (req, res) => {
      const { email } = loginSchema.parse(req.body);

      const [user] = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          clientId: users.clientId,
        })
        .from(users)
        .where(eq(users.email, email));

      if (!user) {
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "No demo account found for that email address",
        );
      }

      const token = signAuthToken(user);
      res.cookie(AUTH_COOKIE_NAME, token, authCookieOptions());
      res.json({ user } satisfies UserResponse);
    }),
  );

  router.post("/logout", (_req, res) => {
    const opts = authCookieOptions();
    res.clearCookie(AUTH_COOKIE_NAME, {
      httpOnly: opts.httpOnly,
      sameSite: opts.sameSite,
      secure: opts.secure,
      path: opts.path,
    });
    res.json({ ok: true });
  });

  router.get("/me", requireAuth(db), (req, res) => {
    res.json({ user: req.user! } satisfies UserResponse);
  });

  return router;
}
