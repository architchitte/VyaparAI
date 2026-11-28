/**
 * /dev/* protection: every request needs header x-admin-token = DEV_ADMIN_TOKEN, and the routes do
 * not exist with NODE_ENV=production unless DEMO_MODE=true.
 */
import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { env } from "./env";
import { AppError } from "./errors";

export const devRoutesEnabled = (): boolean => env.NODE_ENV !== "production" || env.DEMO_MODE;

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const requireDevAdmin: RequestHandler = (req, _res, next) => {
  if (!devRoutesEnabled()) throw new AppError(404, "ROUTE_NOT_FOUND", `No route for ${req.method} ${req.path}`);
  if (!env.DEV_ADMIN_TOKEN) {
    throw new AppError(503, "DEV_ADMIN_TOKEN_MISSING", "Set DEV_ADMIN_TOKEN in apps/api/.env (npm run demo:prepare creates one)");
  }
  const given = req.header("x-admin-token") ?? "";
  if (!sameToken(given, env.DEV_ADMIN_TOKEN)) {
    throw new AppError(401, "ADMIN_TOKEN_REQUIRED", "Header x-admin-token is missing or wrong");
  }
  next();
};
