import { getDb } from "../lib/db";

type StockDbRow = {
  id: string;
  name: string;
  category: string;
  unit: string;
  pack_size: number;
  cost_price: number | null;
  sell_price: number | null;
  current_qty: number | null;
  on_order_qty: number | null;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_lead_days: number | null;
  sales_30d: number;
};

/** Items with stock level, supplier and last-30-days sales. deadStock = no sales in 30 days. */
export async function listStock(merchantId: string) {
  const rows = await getDb()<StockDbRow[]>`
    select i.id, i.name, i.category, i.unit, i.pack_size, i.cost_price, i.sell_price,
           st.current_qty, st.on_order_qty,
           s.id as supplier_id, s.name as supplier_name, s.lead_days as supplier_lead_days,
           coalesce(sales.qty, 0) as sales_30d
    from items i
    left join stock st on st.item_id = i.id and st.merchant_id = i.merchant_id
    left join suppliers s on s.id = i.supplier_id and s.merchant_id = i.merchant_id and not s.archived
    left join lateral (
      select sum(x.qty) as qty from item_sales x
      where x.merchant_id = i.merchant_id and x.item_id = i.id and x.sold_at > now() - interval '30 days'
    ) sales on true
    where i.merchant_id = ${merchantId} and not i.archived
    order by i.name`;

  const items = rows.map((r) => {
    const sales30d = Number(r.sales_30d);
    const current = Number(r.current_qty ?? 0);
    const perDay = sales30d / 30;
    return {
      itemId: r.id,
      name: r.name,
      category: r.category,
      unit: r.unit,
      packSize: Number(r.pack_size),
      costPrice: r.cost_price === null ? null : Number(r.cost_price),
      sellPrice: r.sell_price === null ? null : Number(r.sell_price),
      currentQty: current,
      onOrderQty: Number(r.on_order_qty ?? 0),
      supplier: r.supplier_id ? { id: r.supplier_id, name: r.supplier_name, leadDays: r.supplier_lead_days } : null,
      sales30d,
      avgDailySales: Math.round(perDay * 100) / 100,
      /** Days the current stock lasts at the 30-day average (null if it doesn't sell). */
      daysOfCover: perDay > 0 ? Math.round((current / perDay) * 10) / 10 : null,
      deadStock: sales30d === 0,
      stockValue: Math.round(current * Number(r.cost_price ?? 0)),
    };
  });

  const dead = items.filter((i) => i.deadStock);
  return {
    items,
    deadStockCount: dead.length,
    deadStockValue: dead.reduce((s, i) => s + i.stockValue, 0),
  };
}
