import type { RequestHandler, Response } from "express";
import { getDb } from "./db";
import { env } from "./env";
import { AppError } from "./errors";

export type MerchantContext = {
  id: string;
  shopName: string;
  ownerName: string;
  phone?: string | null;
  maxOfferAmount: number;
  language: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_MS = 60_000;
const cache = new Map<string, { merchant: MerchantContext; at: number }>();

/** Merchant by id (cached 60 s). Jobs use it to run per shop. */
export async function loadMerchant(id: string): Promise<MerchantContext | undefined> {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.merchant;
  const [row] = await getDb()<
    { id: string; shop_name: string; owner_name: string; phone: string | null; max_offer_amount: number; language: string }[]
  >`select id, shop_name, owner_name, phone, max_offer_amount, language from merchants where id = ${id}`;
  if (!row) return undefined;
  const merchant: MerchantContext = {
    id: row.id,
    shopName: row.shop_name,
    ownerName: row.owner_name,
    phone: row.phone,
    maxOfferAmount: Number(row.max_offer_amount),
    language: row.language,
  };
  cache.set(id, { merchant, at: Date.now() });
  return merchant;
}

/**
 * Hackathon auth: the merchant comes from the "x-merchant-id" header, falling back to
 * DEMO_MERCHANT_ID. Every service receives this id and MUST filter every query by it.
 */
export const merchantContext: RequestHandler = async (req, res, next) => {
  const header = req.header("x-merchant-id")?.trim();
  const id = header || env.DEMO_MERCHANT_ID;
  if (!id) {
    throw new AppError(400, "MERCHANT_REQUIRED", "Send x-merchant-id or set DEMO_MERCHANT_ID (run npm run seed)");
  }
  if (!UUID_RE.test(id)) throw new AppError(400, "INVALID_MERCHANT_ID", "x-merchant-id must be a uuid");
  const merchant = await loadMerchant(id);
  if (!merchant) throw new AppError(404, "MERCHANT_NOT_FOUND", `Merchant ${id} not found`);
  res.locals.merchant = merchant;
  next();
};

export function invalidateMerchantCache(id: string): void {
  cache.delete(id);
}

/** The merchant resolved by merchantContext for this request. */
export function currentMerchant(res: Response): MerchantContext {
  const merchant = res.locals.merchant as MerchantContext | undefined;
  if (!merchant) throw new Error("merchantContext middleware did not run for this route");
  return merchant;
}
