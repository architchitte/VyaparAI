import type { Request, Response } from "express";
import type { z } from "zod";
import { AppError } from "./errors";

/** Success response: always { data }. */
export function ok<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ data });
}

/**
 * Stub response: { data, meta: { stub: true } }. `data` has the final documented shape; when the
 * real logic lands the route switches to ok() and nothing else changes for the app.
 */
export function okStub<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ data, meta: { stub: true } });
}

/** Parse req.query with a zod schema (throws ZodError → 400). */
export function parseQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  return schema.parse(req.query);
}

/** Parse req.body with a zod schema (throws ZodError → 400). */
export function parseBody<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  return schema.parse(req.body ?? {});
}

/** Parse a uuid route param. */
export function uuidParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) {
    throw new AppError(400, "INVALID_ID", `${name} must be a uuid`);
  }
  return value;
}
