import { Router } from "express";
import { z } from "zod";
import { logAudit } from "../lib/audit";
import { getDb } from "../lib/db";
import { notFound } from "../lib/errors";
import { ok, parseBody } from "../lib/http";
import { currentMerchant, invalidateMerchantCache } from "../lib/merchant";

export const merchantRouter = Router();

type MerchantRow = { id: string; shop_name: string; owner_name: string; phone: string | null; language: string };
const toView = (r: MerchantRow) => ({
  id: r.id,
  shopName: r.shop_name,
  ownerName: r.owner_name,
  phone: r.phone,
  language: r.language,
});

const patchBody = z
  .object({
    shopName: z.string().trim().min(1).max(100).optional(),
    ownerName: z.string().trim().min(1).max(100).optional(),
    phone: z
      .string()
      .trim()
      .transform((p) => p.replace(/\D/g, ""))
      .pipe(z.string().regex(/^(91)?\d{10}$/, "phone must be 10 digits, optionally with 91"))
      .transform((p) => (p.length === 10 ? `91${p}` : p))
      .nullable()
      .optional(),
    language: z.enum(["hi", "mr", "en"]).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Send at least one field to update");

merchantRouter.get("/merchant", async (_req, res) => {
  const merchantId = currentMerchant(res).id;
  const [row] = await getDb()<MerchantRow[]>`
    select id, shop_name, owner_name, phone, language from merchants where id = ${merchantId}`;
  if (!row) throw notFound("Merchant");
  ok(res, toView(row));
});

merchantRouter.patch("/merchant", async (req, res) => {
  const merchantId = currentMerchant(res).id;
  const body = parseBody(req, patchBody);
  const updated = await getDb().begin(async (tx) => {
    const [existing] = await tx<MerchantRow[]>`
      select id, shop_name, owner_name, phone, language from merchants where id = ${merchantId} for update`;
    if (!existing) throw notFound("Merchant");

    const next = {
      shop_name: body.shopName ?? existing.shop_name,
      owner_name: body.ownerName ?? existing.owner_name,
      phone: body.phone !== undefined ? body.phone : existing.phone,
      language: body.language ?? existing.language,
    };
    const [row] = await tx<MerchantRow[]>`
      update merchants
      set shop_name = ${next.shop_name}, owner_name = ${next.owner_name}, phone = ${next.phone}, language = ${next.language}
      where id = ${merchantId}
      returning id, shop_name, owner_name, phone, language`;
    await logAudit(merchantId, "merchant", "merchant_updated", "merchant", merchantId, body as Record<string, unknown>, tx);
    return row!;
  });
  invalidateMerchantCache(merchantId);
  ok(res, toView(updated));
});
