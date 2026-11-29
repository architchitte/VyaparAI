import { Router } from "express";
import { z } from "zod";
import { ok, parseBody, parseQuery, uuidParam } from "../lib/http";
import { currentMerchant } from "../lib/merchant";
import {
  adjustInventory,
  createInventoryItem,
  deleteInventoryItem,
  getInventory,
  getItemPriceHistory,
  previewReceiveStock,
  receiveStock,
  recordCashSale,
  undoCashSale,
  undoStockReceive,
  updateInventoryItem,
  updateItemSellPrice,
} from "../services/inventory";

export const inventoryRouter = Router();

const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  filter: z.enum(["all", "low", "dead"]).default("all"),
  category: z.string().trim().max(80).optional(),
});

const createItemBody = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(30).default("kg"),
  packSize: z.coerce.number().positive().default(1),
  costPrice: z.coerce.number().nonnegative().nullable().optional(),
  sellPrice: z.coerce.number().nonnegative().nullable().optional(),
  mrp: z.coerce.number().positive().nullable().optional(),
  priceRoundTo: z.coerce.number().int().min(1).max(100).optional(),
  vendorId: z.uuid().nullable().optional(),
  stock: z.coerce.number().nonnegative().default(0),
});

const patchItemBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    category: z.string().trim().min(1).max(80).optional(),
    unit: z.string().trim().min(1).max(30).optional(),
    packSize: z.coerce.number().positive().optional(),
    costPrice: z.coerce.number().nonnegative().nullable().optional(),
    sellPrice: z.coerce.number().nonnegative().nullable().optional(),
    mrp: z.coerce.number().positive().nullable().optional(),
    priceRoundTo: z.coerce.number().int().min(1).max(100).optional(),
    vendorId: z.uuid().nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Send at least one field to update");

const adjustBody = z.object({
  itemId: z.uuid(),
  delta: z.coerce.number().finite().refine((n) => n !== 0, "delta cannot be 0"),
  reason: z.enum(["restock", "correction"]),
});

const receiveBody = z.object({
  itemId: z.uuid(),
  qty: z.coerce.number().positive().max(100_000),
  unitCost: z.coerce.number().nonnegative().max(1_000_000).optional(),
  vendorId: z.uuid().nullable().optional(),
  newSellPrice: z.coerce.number().positive().max(1_000_000).optional(),
});

const sellPriceBody = z.object({
  sellPrice: z.coerce.number().positive().max(1_000_000),
  reason: z.string().trim().max(80).optional(),
});

const cashSaleBody = z.object({
  items: z.array(z.object({ itemId: z.uuid(), qty: z.coerce.number().positive() })).min(1).max(50),
});

inventoryRouter.get("/inventory", async (req, res) => {
  ok(res, await getInventory(currentMerchant(res).id, parseQuery(req, listQuery)));
});

inventoryRouter.post("/inventory/items", async (req, res) => {
  ok(res, await createInventoryItem(currentMerchant(res).id, parseBody(req, createItemBody)), 201);
});

inventoryRouter.patch("/inventory/items/:id", async (req, res) => {
  ok(res, await updateInventoryItem(currentMerchant(res).id, uuidParam(req, "id"), parseBody(req, patchItemBody)));
});

inventoryRouter.delete("/inventory/items/:id", async (req, res) => {
  ok(res, await deleteInventoryItem(currentMerchant(res).id, uuidParam(req, "id")));
});

inventoryRouter.post("/inventory/adjust", async (req, res) => {
  ok(res, await adjustInventory(currentMerchant(res).id, parseBody(req, adjustBody)));
});

inventoryRouter.post("/inventory/receive/preview", async (req, res) => {
  ok(res, await previewReceiveStock(currentMerchant(res).id, parseBody(req, receiveBody)));
});

inventoryRouter.post("/inventory/receive", async (req, res) => {
  ok(res, await receiveStock(currentMerchant(res).id, parseBody(req, receiveBody), "manual"), 201);
});

inventoryRouter.post("/inventory/receive/:purchaseId/undo", async (req, res) => {
  ok(res, await undoStockReceive(currentMerchant(res).id, uuidParam(req, "purchaseId")));
});

inventoryRouter.patch("/inventory/items/:id/sell-price", async (req, res) => {
  const { sellPrice, reason } = parseBody(req, sellPriceBody);
  ok(res, await updateItemSellPrice(currentMerchant(res).id, uuidParam(req, "id"), sellPrice, reason));
});

inventoryRouter.get("/inventory/items/:id/price-history", async (req, res) => {
  ok(res, await getItemPriceHistory(currentMerchant(res).id, uuidParam(req, "id")));
});

inventoryRouter.post("/inventory/cash-sale", async (req, res) => {
  ok(res, await recordCashSale(currentMerchant(res).id, parseBody(req, cashSaleBody).items), 201);
});

inventoryRouter.post("/inventory/cash-sale/:saleId/undo", async (req, res) => {
  ok(res, await undoCashSale(currentMerchant(res).id, uuidParam(req, "saleId")));
});
