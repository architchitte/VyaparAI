import type {
  DashboardToday, InventoryItem, InventoryItemBody, InventoryResponse, Merchant, SummaryToday, Vendor,
} from "../types";

// Mutable demo store (U-B) so add / edit / delete / adjust work before the backend is ready.
// Data copies the seed (root CLAUDE.md → Demo data). Prices and ids are placeholders.
const V_GUPTA = "eeae0000-0000-4000-8000-000000000001";
const V_PATANG = "eeae0000-0000-4000-8000-000000000002";

const vendors: Omit<Vendor, "itemCount">[] = [
  { id: V_GUPTA, name: "Gupta Traders", phone: "+919000000003", language: "hi", leadDays: 2 },
  { id: V_PATANG, name: "Shree Patang Bhandar", phone: "+919000000011", language: "hi", leadDays: 1 },
];

type Raw = Omit<InventoryItem, "vendorName" | "status"> & { dead?: boolean };
const item = (n: number, name: string, category: string, unit: string, stock: number, costPrice: number, sellPrice: number,
  vendorId: string | null, dailyAvg: number, packSize = 1): Raw => ({
  id: `32030000-0000-4000-8000-${String(n).padStart(12, "0")}`, name, category, unit, packSize, costPrice, sellPrice, vendorId, stock, dailyAvg,
});
const items: Raw[] = [
  item(1, "Safed Til (1kg)", "groceries", "kg", 3, 160, 190, V_GUPTA, 0.5),
  item(2, "Gud (1kg)", "groceries", "kg", 5, 55, 70, V_GUPTA, 0.6),
  item(3, "Moongfali (1kg)", "groceries", "kg", 2, 120, 140, V_GUPTA, 0.4),
  item(4, "Kite Thread (roll)", "kites", "roll", 4, 60, 90, V_PATANG, 0.8),
  item(5, "Sunflower Oil (1L)", "groceries", "L", 24, 135, 160, V_GUPTA, 3.2, 12),
  item(6, "Basmati Rice (5kg)", "groceries", "bag", 30, 420, 499, V_GUPTA, 1.1),
  { ...item(7, "Oats (500g)", "groceries", "pack", 18, 85, 110, V_GUPTA, 0), dead: true },
  { ...item(8, "Olive Oil (1L)", "groceries", "bottle", 9, 620, 750, V_GUPTA, 0), dead: true },
  item(9, "Milk (500ml)", "dairy", "pack", 20, 27, 30, null, 18),
];
let merchant: Merchant = {
  id: "aa396511-2040-41b3-9b74-a4600f27856e", shopName: "Sharma Kirana Store", ownerName: "Ramesh Sharma",
  phone: "+919000000001", language: "hi",
};
let seq = 100;

// Dead = seeded "no sales in 35+ days"; low = cover <= vendor lead time + 7 days (items with a vendor only).
const statusOf = (i: Raw): InventoryItem["status"] => {
  if (i.dead) return "dead";
  const lead = vendors.find((v) => v.id === i.vendorId)?.leadDays;
  return lead !== undefined && i.dailyAvg > 0 && i.stock / i.dailyAvg <= lead + 7 ? "low" : "ok";
};
const view = ({ dead: _dead, ...i }: Raw): InventoryItem => ({
  ...i, vendorName: vendors.find((v) => v.id === i.vendorId)?.name ?? null, status: statusOf({ ...i, dead: _dead }),
});

export function listInventory(q: URLSearchParams): InventoryResponse {
  const search = (q.get("search") ?? "").toLowerCase();
  const filter = q.get("filter") ?? "all";
  const category = q.get("category");
  const all = items.map(view);
  return {
    items: all.filter((i) =>
      (!search || i.name.toLowerCase().includes(search)) &&
      (filter === "all" || i.status === filter) &&
      (!category || i.category === category)),
    categories: [...new Set(all.map((i) => i.category))],
  };
}
export function createItem(b: Partial<InventoryItemBody>): InventoryItem {
  const raw = { ...item(seq++, b.name ?? "Item", b.category ?? "groceries", b.unit ?? "pc", b.stock ?? 0,
    b.costPrice ?? 0, b.sellPrice ?? 0, b.vendorId ?? null, 0, b.packSize ?? 1) };
  items.push(raw);
  return view(raw);
}
export function updateItem(id: string, b: Partial<InventoryItemBody>): InventoryItem | undefined {
  const raw = items.find((i) => i.id === id);
  if (!raw) return undefined;
  Object.assign(raw, b);
  return view(raw);
}
export function deleteItem(id: string) {
  const idx = items.findIndex((i) => i.id === id);
  if (idx >= 0) items.splice(idx, 1);
  return { deleted: true as const };
}
export function adjust(itemId: string, delta: number): InventoryItem | undefined {
  const raw = items.find((i) => i.id === itemId);
  if (!raw) return undefined;
  raw.stock = Math.max(0, raw.stock + delta);
  return view(raw);
}

export function listVendors() {
  return { vendors: vendors.map((v) => ({ ...v, itemCount: items.filter((i) => i.vendorId === v.id).length })) };
}
export function createVendor(b: Partial<Vendor>): Vendor {
  const v = { id: `eeae0000-0000-4000-8000-${String(seq++).padStart(12, "0")}`, name: b.name ?? "Vendor",
    phone: b.phone ?? "", language: b.language ?? "hi", leadDays: b.leadDays ?? 1 };
  vendors.push(v);
  return { ...v, itemCount: 0 };
}
export function updateVendor(id: string, b: Partial<Vendor>): Vendor | undefined {
  const v = vendors.find((x) => x.id === id);
  if (!v) return undefined;
  Object.assign(v, b);
  return { ...v, itemCount: items.filter((i) => i.vendorId === id).length };
}
export function deleteVendor(id: string) {
  const soft = items.some((i) => i.vendorId === id);
  const idx = vendors.findIndex((v) => v.id === id);
  if (idx >= 0) vendors.splice(idx, 1);
  return { deleted: true as const, soft };
}

export const getMerchant = () => merchant;
export function updateMerchant(b: Partial<Merchant>) {
  merchant = { ...merchant, ...b, id: merchant.id };
  return merchant;
}

export function dashboardToday(): DashboardToday {
  const all = items.map(view);
  const low = all.filter((i) => i.status === "low");
  return {
    sales: { total: 8450, upi: 6950, cash: 1500, count: 40, changePct: 12 },
    inventory: {
      items: all.length, low: low.length, dead: all.filter((i) => i.status === "dead").length,
      lowItems: low.slice(0, 3).map(({ id, name, stock, unit }) => ({ id, name, stock, unit })),
    },
    vendors: { count: vendors.length },
    khata: { totalDue: 14050, overdueCount: 3 },
  };
}

export const summaryToday: SummaryToday = {
  date: "2026-11-28",
  text: "आज की बिक्री 8,450 रुपये रही, पिछले हफ़्ते से 12% ज़्यादा। सबसे ज़्यादा बासमती चावल बिका। पुराना उधार 6,750 रुपये है। कल सुनीता देवी को याद दिलाइए।",
  points: [
    { labelHi: "आज की बिक्री", labelEn: "Today's sales", value: "₹8,450 (+12%)" },
    { labelHi: "सबसे ज़्यादा बिका", labelEn: "Top item", value: "Basmati Rice (5kg)" },
    { labelHi: "पुराना उधार", labelEn: "Old dues", value: "₹6,750" },
    { labelHi: "कल का काम", labelEn: "Tomorrow", value: "Sunita Devi ko reminder" },
  ],
  generatedAt: "2026-11-28T15:30:00.000Z",
};
