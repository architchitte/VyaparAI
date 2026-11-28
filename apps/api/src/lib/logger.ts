import type { RequestHandler } from "express";

/** One line per request: "GET /khata?sort=oldest 200 34ms". */
export const requestLogger: RequestHandler = (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const merchant = req.header("x-merchant-id");
    console.log(
      `${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(0)}ms${merchant ? ` m=${merchant.slice(0, 8)}` : ""}`,
    );
  });
  next();
};
