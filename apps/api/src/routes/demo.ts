import { Router } from "express";
import { getDb } from "../lib/db";
import { env } from "../lib/env";
import { AppError } from "../lib/errors";
import { demoLivePage } from "../pages/demoLive";

/** Projector page for the demo. Uses ?merchantId= or DEMO_MERCHANT_ID. */
export const demoRouter = Router();

demoRouter.get("/demo/live", async (req, res) => {
  const merchantId = typeof req.query.merchantId === "string" ? req.query.merchantId : env.DEMO_MERCHANT_ID;
  if (!merchantId) throw new AppError(400, "MERCHANT_REQUIRED", "Run npm run seed or pass ?merchantId=");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId)) {
    throw new AppError(400, "INVALID_MERCHANT_ID", "merchantId must be a uuid");
  }
  const [m] = await getDb()<{ shop_name: string }[]>`select shop_name from merchants where id = ${merchantId}`;
  if (!m) throw new AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found");
  res.type("html").send(demoLivePage({ shopName: m.shop_name, merchantId, mock: env.MOCK_PAYTM }));
});
