import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config";
import type { Database } from "../db";
import { users } from "../db/schema";
import type { UserRole } from "../domain/stateMachine";
import { AppError, asyncHandler } from "./errors";

export const AUTH_COOKIE_NAME = "payrun_token";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  clientId: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface JwtPayload {
  sub: string;
}

export function signAuthToken(user: AuthUser): string {
  return jwt.sign({ sub: user.id }, config.JWT_SECRET, {
    expiresIn: "7d",
  });
}

export function authCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

export function requireAuth(db: Database) {
  return asyncHandler(
    async (req: Request, _res: Response, next: NextFunction) => {
      const token = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
      if (!token) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      let payload: JwtPayload;
      try {
        const decoded = jwt.verify(token, config.JWT_SECRET);
        if (typeof decoded === "string" || typeof decoded.sub !== "string") {
          throw new Error("Invalid token payload");
        }
        payload = { sub: decoded.sub };
      } catch {
        throw new AppError(401, "UNAUTHORIZED", "Invalid or expired session");
      }

      const [user] = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          clientId: users.clientId,
        })
        .from(users)
        .where(eq(users.id, payload.sub));

      if (!user) {
        throw new AppError(401, "UNAUTHORIZED", "User session is no longer valid");
      }

      req.user = user;
      next();
    },
  );
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, "UNAUTHORIZED", "Authentication required"));
      return;
    }

    if (!roles.includes(req.user.role)) {
      next(new AppError(403, "FORBIDDEN_ROLE", "Insufficient permissions"));
      return;
    }

    next();
  };
}
