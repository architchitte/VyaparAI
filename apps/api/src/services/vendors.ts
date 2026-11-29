import { logAudit } from "../lib/audit";
import { getDb, type Queryable } from "../lib/db";
import { notFound } from "../lib/errors";

export type VendorView = {
  id: string;
  name: string;
  phone: string | null;
  language: string;
  leadDays: number;
  itemCount: number;
};

type VendorRow = {
  id: string;
  name: string;
  phone: string | null;
  language: string;
  lead_days: number;
  item_count: number;
};

const toView = (r: VendorRow): VendorView => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  language: r.language,
  leadDays: Number(r.lead_days),
  itemCount: Number(r.item_count ?? 0),
});

async function loadVendor(db: Queryable, merchantId: string, vendorId: string): Promise<VendorView> {
  const [row] = await db<VendorRow[]>`
    select s.id, s.name, s.phone, s.language, s.lead_days,
           count(i.id) filter (where not i.archived)::int as item_count
    from suppliers s
    left join items i on i.supplier_id = s.id and i.merchant_id = s.merchant_id
    where s.merchant_id = ${merchantId} and s.id = ${vendorId} and not s.archived
    group by s.id`;
  if (!row) throw notFound("Vendor");
  return toView(row);
}

export async function listVendors(merchantId: string): Promise<{ vendors: VendorView[] }> {
  const rows = await getDb()<VendorRow[]>`
    select s.id, s.name, s.phone, s.language, s.lead_days,
           count(i.id) filter (where not i.archived)::int as item_count
    from suppliers s
    left join items i on i.supplier_id = s.id and i.merchant_id = s.merchant_id
    where s.merchant_id = ${merchantId} and not s.archived
    group by s.id
    order by s.name`;
  return { vendors: rows.map(toView) };
}

export async function createVendor(
  merchantId: string,
  input: { name: string; phone?: string | null; language: "hi" | "mr" | "en"; leadDays: number },
): Promise<VendorView> {
  return getDb().begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into suppliers (merchant_id, name, phone, language, lead_days)
      values (${merchantId}, ${input.name}, ${input.phone ?? null}, ${input.language}, ${input.leadDays})
      returning id`;
    await logAudit(merchantId, "merchant", "vendor_created", "vendor", row!.id, { name: input.name }, tx);
    return loadVendor(tx, merchantId, row!.id);
  });
}

export async function updateVendor(
  merchantId: string,
  vendorId: string,
  patch: { name?: string; phone?: string | null; language?: "hi" | "mr" | "en"; leadDays?: number },
): Promise<VendorView> {
  return getDb().begin(async (tx) => {
    const [existing] = await tx<{ id: string; name: string; phone: string | null; language: string; lead_days: number }[]>`
      select id, name, phone, language, lead_days from suppliers
      where merchant_id = ${merchantId} and id = ${vendorId} and not archived
      for update`;
    if (!existing) throw notFound("Vendor");

    await tx`
      update suppliers
      set name = ${patch.name ?? existing.name},
          phone = ${patch.phone !== undefined ? patch.phone : existing.phone},
          language = ${patch.language ?? existing.language},
          lead_days = ${patch.leadDays ?? existing.lead_days}
      where merchant_id = ${merchantId} and id = ${vendorId}`;
    await logAudit(merchantId, "merchant", "vendor_updated", "vendor", vendorId, patch as Record<string, unknown>, tx);
    return loadVendor(tx, merchantId, vendorId);
  });
}

export async function deleteVendor(merchantId: string, vendorId: string): Promise<{ deleted: true; soft: boolean }> {
  return getDb().begin(async (tx) => {
    const [existing] = await tx<{ id: string; name: string }[]>`
      select id, name from suppliers where merchant_id = ${merchantId} and id = ${vendorId} and not archived for update`;
    if (!existing) throw notFound("Vendor");

    const [refs] = await tx<{ has_refs: boolean }[]>`
      select (
        exists(select 1 from items where merchant_id = ${merchantId} and supplier_id = ${vendorId})
        or exists(select 1 from proposals where merchant_id = ${merchantId} and supplier_id = ${vendorId})
      ) as has_refs`;

    if (refs!.has_refs) {
      await tx`update suppliers set archived = true where merchant_id = ${merchantId} and id = ${vendorId}`;
      await logAudit(merchantId, "merchant", "vendor_archived", "vendor", vendorId, { name: existing.name }, tx);
      return { deleted: true, soft: true };
    }

    await tx`delete from suppliers where merchant_id = ${merchantId} and id = ${vendorId}`;
    await logAudit(merchantId, "merchant", "vendor_deleted", "vendor", vendorId, { name: existing.name }, tx);
    return { deleted: true, soft: false };
  });
}

export async function findVendorByPhone(merchantId: string, phone: string) {
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (digits.length !== 10) return undefined;
  const [row] = await getDb()<{ id: string; name: string; phone: string | null }[]>`
    select id, name, phone from suppliers
    where merchant_id = ${merchantId} and not archived
      and right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = ${digits}
    limit 1`;
  return row;
}

export async function linkItemsToVendor(
  merchantId: string,
  vendorId: string,
  itemIds: string[],
): Promise<Array<{ itemId: string; previousVendorId: string | null }>> {
  if (!itemIds.length) return [];
  return getDb().begin(async (tx) => {
    const prevRows = await tx<{ id: string; supplier_id: string | null }[]>`
      select id, supplier_id from items
      where merchant_id = ${merchantId} and id in ${tx(itemIds)} and not archived`;
    await tx`
      update items set supplier_id = ${vendorId}
      where merchant_id = ${merchantId} and id in ${tx(itemIds)} and not archived`;
    await logAudit(merchantId, "merchant", "vendor_items_linked", "vendor", vendorId, { itemIds }, tx);
    return prevRows.map((r) => ({ itemId: r.id, previousVendorId: r.supplier_id }));
  });
}

export async function softDeleteVendorIfUnused(
  merchantId: string,
  vendorId: string,
  unlinkItemRestores: Array<{ itemId: string; previousVendorId: string | null }> = [],
) {
  return getDb().begin(async (tx) => {
    const [existing] = await tx<{ id: string; name: string }[]>`
      select id, name from suppliers where merchant_id = ${merchantId} and id = ${vendorId} and not archived for update`;
    if (!existing) throw notFound("Vendor");

    for (const r of unlinkItemRestores) {
      await tx`
        update items set supplier_id = ${r.previousVendorId}
        where merchant_id = ${merchantId} and id = ${r.itemId} and supplier_id = ${vendorId}`;
    }

    const [refs] = await tx<{ has_refs: boolean }[]>`
      select (
        exists(select 1 from items where merchant_id = ${merchantId} and supplier_id = ${vendorId} and not archived)
        or exists(select 1 from proposals where merchant_id = ${merchantId} and supplier_id = ${vendorId} and status not in ('undone', 'rejected'))
      ) as has_refs`;
    if (refs!.has_refs) {
      return { deleted: false as const, reason: "Vendor already has linked items or active orders" };
    }
    await tx`update suppliers set archived = true where merchant_id = ${merchantId} and id = ${vendorId}`;
    await logAudit(merchantId, "merchant", "vendor_archived", "vendor", vendorId, { name: existing.name }, tx);
    return { deleted: true as const, soft: true as const };
  });
}
