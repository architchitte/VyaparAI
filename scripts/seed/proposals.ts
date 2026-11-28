import { randomUUID } from "node:crypto";
import { MERCHANT } from "./config";
import type { SeedContext, SeededCustomer, SeededItem } from "./context";

type ProposalType = "udhaar_reminder" | "winback_offer" | "restock_order";
type FinalStatus = "sent" | "done" | "won_back" | "rejected";

export type ProposalRow = {
  id: string;
  merchant_id: string;
  type: ProposalType;
  customer_id: string | null;
  supplier_id: string | null;
  payload: Record<string, unknown>;
  reason: string;
  priority: number;
  status: FinalStatus;
  created_by: "agent";
  approved_at: Date | null;
  executed_at: Date | null;
  created_at: Date;
};

export type AuditRow = {
  merchant_id: string;
  actor: "agent" | "merchant" | "system";
  action: string;
  entity: string;
  entity_id: string;
  details: Record<string, unknown>;
  created_at: Date;
};

export type MessageRow = {
  id: string;
  merchant_id: string;
  proposal_id: string;
  to_phone: string;
  template_name: string;
  body: string;
  wa_message_id: string;
  status: "delivered" | "read";
  sent_at: Date;
  created_at: Date;
};

export type ProposalResult = {
  proposals: ProposalRow[];
  audit: AuditRow[];
  messages: MessageRow[];
  /** Customers we messaged → time of the latest message. */
  contacted: Map<string, Date>;
};

type Plan =
  | { type: "udhaar_reminder"; customer: string; daysAgo: number; status: FinalStatus }
  | { type: "winback_offer"; customer: string; daysAgo: number; status: FinalStatus; offer: number }
  | { type: "restock_order"; supplier: "gupta" | "patang"; daysAgo: number; items: Array<[string, number]> };

/** 20 past proposals over the last 30 days: 18 approved (4 won back), 2 rejected. No pending ones. */
function plans(settledDays: Map<string, number>): Plan[] {
  const settledReminder = (name: string): Plan => ({
    type: "udhaar_reminder",
    customer: name,
    daysAgo: Math.min((settledDays.get(name) ?? 1) + 2, 29),
    status: "done",
  });
  return [
    settledReminder("Nitin Bhosale"),
    settledReminder("Geeta Rawat"),
    settledReminder("Harish Menon"),
    // Older than 7 days (RECONTACT_DAYS): today's udhaarScan proposes these three again.
    { type: "udhaar_reminder", customer: "Deepak Tiwari", daysAgo: 10, status: "sent" },
    { type: "udhaar_reminder", customer: "Sunita Devi", daysAgo: 9, status: "sent" },
    { type: "udhaar_reminder", customer: "Mohanlal Yadav", daysAgo: 8, status: "sent" },
    { type: "udhaar_reminder", customer: "Suresh Patil", daysAgo: 6, status: "sent" },
    { type: "udhaar_reminder", customer: "Kavita Joshi", daysAgo: 1, status: "rejected" },
    { type: "winback_offer", customer: "Meena Agarwal", daysAgo: 26, status: "won_back", offer: 25 },
    { type: "winback_offer", customer: "Tarun Bhatt", daysAgo: 22, status: "won_back", offer: 20 },
    { type: "winback_offer", customer: "Swati Jadhav", daysAgo: 17, status: "won_back", offer: 30 },
    { type: "winback_offer", customer: "Kiran Salunkhe", daysAgo: 28, status: "won_back", offer: 30 },
    { type: "winback_offer", customer: "Sanjay Kadam", daysAgo: 8, status: "sent", offer: 25 },
    { type: "winback_offer", customer: "Rekha Pillai", daysAgo: 5, status: "sent", offer: 20 },
    { type: "winback_offer", customer: "Imran Qureshi", daysAgo: 3, status: "sent", offer: 30 },
    { type: "winback_offer", customer: "Prakash Shinde", daysAgo: 14, status: "rejected", offer: 20 },
    { type: "restock_order", supplier: "gupta", daysAgo: 27, items: [["Cheeni (Sugar, 1kg)", 25], ["Sunflower Oil (1L)", 20], ["Kaju (Cashew, 250g)", 10]] },
    { type: "restock_order", supplier: "gupta", daysAgo: 19, items: [["Atta (5kg)", 10], ["Toor Dal (1kg)", 15]] },
    { type: "restock_order", supplier: "patang", daysAgo: 15, items: [["Patang (Kite)", 50], ["Manja Kite Thread (roll)", 6]] },
    { type: "restock_order", supplier: "gupta", daysAgo: 9, items: [["Chai Patti (250g)", 12], ["Maggi Noodles (70g)", 48], ["Biscuits (Glucose)", 60]] },
  ];
}

export function generateProposals(
  ctx: SeedContext,
  customers: SeededCustomer[],
  items: SeededItem[],
  suppliers: Record<"gupta" | "patang", { id: string; name: string; phone: string }>,
  balances: Map<string, number>,
  settledDays: Map<string, number>,
): ProposalResult {
  const { rng, clock, merchantId } = ctx;
  const byName = new Map(customers.map((c) => [c.name, c]));
  const itemByName = new Map(items.map((i) => [i.name, i]));
  const result: ProposalResult = { proposals: [], audit: [], messages: [], contacted: new Map() };
  let waCounter = 1;

  for (const plan of plans(settledDays)) {
    const id = randomUUID();
    const createdAt = clock.at(plan.daysAgo, rng.int(19, 20), rng.int(0, 59));
    const status: FinalStatus = plan.type === "restock_order" ? "done" : plan.status;
    const approvedAt = status === "rejected" ? null : new Date(createdAt.getTime() + rng.int(3, 90) * 60_000);
    const decidedAt = approvedAt ?? new Date(createdAt.getTime() + rng.int(3, 90) * 60_000);
    const executedAt = approvedAt ? new Date(approvedAt.getTime() + rng.int(20, 90) * 1000) : null;

    let customer: SeededCustomer | undefined;
    let supplierId: string | null = null;
    let payload: Record<string, unknown>;
    let reason: string;
    let message: { to: string; template: string; body: string } | undefined;

    if (plan.type === "restock_order") {
      const supplier = suppliers[plan.supplier];
      supplierId = supplier.id;
      const lines = plan.items.map(([name, qty]) => {
        const item = itemByName.get(name);
        if (!item) throw new Error(`restock plan: unknown item ${name}`);
        return { item_id: item.id, name, qty, unit: item.unit, cost: item.cost * qty };
      });
      const total = lines.reduce((s, l) => s + l.cost, 0);
      payload = { supplier: supplier.name, items: lines, estimated_cost: total };
      reason = `अगले हफ्ते की बिक्री के हिसाब से ${lines.length} सामान का स्टॉक कम है`;
      message = {
        to: supplier.phone,
        template: "restock_order_hi",
        body: `नमस्ते ${supplier.name}, ${MERCHANT.shop_name} का ऑर्डर: ${lines.map((l) => `${l.name} × ${l.qty}`).join(", ")}`,
      };
    } else {
      customer = byName.get(plan.customer);
      if (!customer?.phone) throw new Error(`proposal plan: ${plan.customer} missing or has no phone`);
      if (plan.type === "udhaar_reminder") {
        const amount = balances.get(customer.id) ?? customer.settledThisMonth ?? 0;
        const link = `https://paytm.me/demo-${id.slice(0, 8)}`;
        payload = { amount, link_url: link };
        reason = `₹${amount} बकाया है, याद दिलाने का समय`;
        message = {
          to: customer.phone,
          template: "udhaar_reminder_hi",
          body: `नमस्ते ${customer.name}, ${MERCHANT.shop_name} पर आपका ₹${amount} बकाया है। इस लिंक से भुगतान करें: ${link}`,
        };
      } else {
        payload = { offer_amount: plan.offer };
        reason = `${customer.name} हर ${customer.gap} दिन आते थे, अब कुछ दिनों से नहीं आए`;
        message = {
          to: customer.phone,
          template: "winback_offer_hi",
          body: `नमस्ते ${customer.name}, बहुत दिन हो गए! अगली खरीद पर ₹${plan.offer} की छूट — ${MERCHANT.shop_name}`,
        };
      }
      payload = { ...payload, message: message.body };
    }

    result.proposals.push({
      id,
      merchant_id: merchantId,
      type: plan.type,
      customer_id: customer?.id ?? null,
      supplier_id: supplierId,
      payload,
      reason,
      priority: rng.int(10, 100),
      status,
      created_by: "agent",
      approved_at: approvedAt,
      executed_at: executedAt,
      created_at: createdAt,
    });

    const audit = (actor: AuditRow["actor"], action: string, at: Date, details: Record<string, unknown>) =>
      result.audit.push({ merchant_id: merchantId, actor, action, entity: "proposal", entity_id: id, details, created_at: at });

    audit("agent", "proposal_created", createdAt, { type: plan.type, reason });
    if (!approvedAt || !executedAt) {
      audit("merchant", "proposal_rejected", decidedAt, { type: plan.type });
      continue;
    }
    audit("merchant", "proposal_approved", approvedAt, { type: plan.type });

    const waId = `wamid.SEED${String(waCounter++).padStart(4, "0")}`;
    result.messages.push({
      id: randomUUID(),
      merchant_id: merchantId,
      proposal_id: id,
      to_phone: message.to,
      template_name: message.template,
      body: message.body,
      wa_message_id: waId,
      status: rng.chance(0.7) ? "read" : "delivered",
      sent_at: executedAt,
      created_at: executedAt,
    });
    audit("system", "proposal_executed", executedAt, { type: plan.type, status, wa_message_id: waId });

    if (customer) result.contacted.set(customer.id, executedAt);
  }

  return result;
}
