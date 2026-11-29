import type {
  BriefingResponse, HealthResponse, HomeSummary, KhataOverview, PaymentView,
  ProposalView, RegularsResponse, RestockResponse, StockResponse, LoanScoreResponse,
  VoiceCommandResponse,
} from "../types";

const ID = {
  merchant: "aa396511-2040-41b3-9b74-a4600f27856e",
  deepak: "2baf0000-0000-4000-8000-000000000001",
  sunita: "2baf0000-0000-4000-8000-000000000002",
  mohanlal: "2baf0000-0000-4000-8000-000000000003",
  suresh: "2baf0000-0000-4000-8000-000000000004",
  mehta: "2baf0000-0000-4000-8000-000000000005",
  proposal: "f63c0000-0000-4000-8000-000000000001",
  entry: "e1000000-0000-4000-8000-000000000001",
  item: "32030000-0000-4000-8000-000000000001",
  supplier: "eeae0000-0000-4000-8000-000000000001",
  gud: "32030000-0000-4000-8000-000000000002",
  moongfali: "32030000-0000-4000-8000-000000000003",
  sale: "5a1e0000-0000-4000-8000-000000000001",
};
const timings = { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 };
const now = "2026-11-28T09:30:10.000Z";
const payment = (id: string, name: string, amount: number, minutesAgo: number): PaymentView => ({
  id, customerId: null, name, isWalkIn: false, amount, paidAt: now,
  minutesAgo, ago: `${minutesAgo} min ago`, paymentMode: "UPI", source: "seed",
  status: "SUCCESS", paytmOrderId: null,
});
const payments: PaymentView[] = [
  payment("34d30000-0000-4000-8000-000000000001", "Priya Nair", 340, 2),
  payment("34d30000-0000-4000-8000-000000000002", "Amit Verma", 685, 9),
  payment("34d30000-0000-4000-8000-000000000003", "Neha Kulkarni", 190, 18),
  payment("34d30000-0000-4000-8000-000000000004", "Vikram Singh", 120, 32),
];

export const fixtures = {
  health: {
    status: "ok", service: "vyaparai-api", time: "28/11/2026, 3:15:49 pm",
    timezone: "Asia/Kolkata", database: { ok: true, latencyMs: 0 },
    mocks: { MOCK_LLM: true, MOCK_VOICE: true, MOCK_PAYTM: true, MOCK_WHATSAPP: true },
    mocksOn: ["MOCK_LLM", "MOCK_VOICE", "MOCK_PAYTM", "MOCK_WHATSAPP"],
    demoMerchantId: ID.merchant,
    config: { supabase: false, llm: "mock", voice: "mock", paytm: "mock", whatsapp: "mock" },
    whatsapp: { sendDelaySeconds: 20, allowlisted: 0 },
  } satisfies HealthResponse,
  home: {
    merchant: { id: ID.merchant, shopName: "Sharma Kirana Store", ownerName: "Ramesh Sharma" },
    todaySales: 8450, todayPaymentsCount: 40, changeVsSameWeekdayLastWeek: 12,
    sameWeekdayLastWeekSales: 7545,
    sparkline: { today: [{ hour: 7, amount: 1582 }, { hour: 8, amount: 1025 }],
      last7Days: [{ date: "2026-11-27", amount: 11640 }, { date: "2026-11-28", amount: 8450 }] },
    latestPayments: payments.map(({ id, name, isWalkIn, amount, minutesAgo, ago }) =>
      ({ id, name, isWalkIn, amount, minutesAgo, ago })),
    pendingSuggestions: 1,
  } satisfies HomeSummary,
  khata: {
    totalDue: 14050, recoveredThisMonth: 6800, customersWithDues: 10,
    customers: [
      [ID.deepak, "Deepak Tiwari", "DT", 2100, 21],
      [ID.sunita, "Sunita Devi", "SD", 1200, 18],
      [ID.mohanlal, "Mohanlal Yadav", "MY", 3450, 16],
      [ID.suresh, "Suresh Patil", "SP", 450, 9],
      ["2baf0000-0000-4000-8000-000000000006", "Kavita Joshi", "KJ", 890, 5],
      ["2baf0000-0000-4000-8000-000000000007", "Manoj Chauhan", "MC", 1350, 4],
      ["2baf0000-0000-4000-8000-000000000008", "Pooja Mishra", "PM", 1280, 3],
      ["2baf0000-0000-4000-8000-000000000009", "Rekha Pillai", "RP", 1240, 2],
      ["2baf0000-0000-4000-8000-000000000010", "Sanjay Kadam", "SK", 1150, 2],
      ["2baf0000-0000-4000-8000-000000000011", "Imran Qureshi", "IQ", 940, 1],
    ].map(([customerId, name, initials, balance, daysOverdue], index) => ({
      customerId: String(customerId), name: String(name), initials: String(initials),
      balance: Number(balance), daysOverdue: Number(daysOverdue),
      phone: `9190000000${String([2, 1, 3, 5, 4, 6, 7, 8, 9, 10][index]).padStart(2, "0")}`,
      isOld: Number(daysOverdue) > 15,
      oldestUnpaidAt: now, lastReminderAt: null,
    })),
  } satisfies KhataOverview,
  proposals: {
    proposals: [
      {
        id: "f63c0000-0000-4000-8000-000000000002",
        type: "udhaar_reminder",
        typeLabel: "उधार रिमाइंडर",
        title: "Sunita Devi को उधार रिमाइंडर",
        reason: "18 दिन से ₹1,200 बाकी",
        payload: {
          amount: 1200,
          message: "Namaste Sunita Devi ji, Sharma Kirana Store par ₹1,200 baaki hai.",
          link_url: "https://example.invalid/mock-paytm/pay/demo-sunita",
        },
        preview: {
          message: "Namaste Sunita Devi ji, Sharma Kirana Store par ₹1,200 baaki hai.",
          offerAmount: null,
          amount: 1200,
          items: null,
        },
        priority: 9,
        status: "pending",
        createdBy: "agent",
        customer: { id: ID.sunita, name: "Sunita Devi" },
        supplier: null,
        createdAt: now,
        approvedAt: null,
        executedAt: null,
        undoableUntil: null,
      },
      {
        id: "f63c0000-0000-4000-8000-000000000003",
        type: "restock_order", category: "festive_restock",
        typeLabel: "स्टॉक ऑर्डर",
        title: "Shree Patang Bhandar को ऑर्डर",
        reason: "Makar Sankranti से पहले मांझा कम है (4 रोल)",
        payload: { festival: "Makar Sankranti", total: 1800, supplier: { name: "Shree Patang Bhandar" },
          items: [{ item_id: "32030000-0000-4000-8000-000000000009", name: "Kite Thread (Manjha)", qty: 12, unit: "roll", pack_size: 6, unit_cost: 150, cost: 1800 }] },
        preview: { message: null, offerAmount: null, amount: 1800,
          items: [{ item_id: "32030000-0000-4000-8000-000000000009", name: "Kite Thread (Manjha)", qty: 12, unit: "roll", pack_size: 6, unit_cost: 150, cost: 1800 }] },
        priority: 8, status: "pending", createdBy: "agent",
        customer: null, supplier: { id: "eeae0000-0000-4000-8000-000000000002", name: "Shree Patang Bhandar" },
        createdAt: now, approvedAt: null, executedAt: null, undoableUntil: null,
      },
      {
        id: "f63c0000-0000-4000-8000-000000000004",
        type: "restock_order", category: "stock_order",
        typeLabel: "स्टॉक ऑर्डर",
        title: "Gupta Traders को ऑर्डर",
        reason: "Sunflower Oil 24 बचा, 6 दिन का स्टॉक",
        payload: { total: 3480, supplier: { name: "Gupta Traders" },
          items: [
            { item_id: "32030000-0000-4000-8000-000000000010", name: "Sunflower Oil (1L)", qty: 24, unit: "pc", pack_size: 12, unit_cost: 145, cost: 3480 },
          ] },
        preview: { message: null, offerAmount: null, amount: 3480,
          items: [{ item_id: "32030000-0000-4000-8000-000000000010", name: "Sunflower Oil (1L)", qty: 24, unit: "pc", pack_size: 12, unit_cost: 145, cost: 3480 }] },
        priority: 7, status: "pending", createdBy: "agent",
        customer: null, supplier: { id: ID.supplier, name: "Gupta Traders" },
        createdAt: now, approvedAt: null, executedAt: null, undoableUntil: null,
      },
      {
        id: "f63c0000-0000-4000-8000-000000000005",
        type: "payment_followup", category: "payment",
        typeLabel: "पेमेंट फ़ॉलो-अप",
        title: "Rekha Pillai का पेमेंट नहीं आया",
        reason: "₹1,240 का लिंक 2 दिन से खुला है",
        payload: { amount: 1240, message: "Namaste Rekha Pillai ji, ₹1,240 ka payment link abhi baaki hai. Jab suvidha ho, bhej dijiye." },
        preview: { message: "Namaste Rekha Pillai ji, ₹1,240 ka payment link abhi baaki hai. Jab suvidha ho, bhej dijiye.", offerAmount: null, amount: 1240, items: null },
        priority: 6, status: "pending", createdBy: "agent",
        customer: { id: "2baf0000-0000-4000-8000-000000000008", name: "Rekha Pillai" }, supplier: null,
        createdAt: now, approvedAt: null, executedAt: null, undoableUntil: null,
      },
    ] as ProposalView[],
  },
  stock: {
    items: [{ itemId: ID.item, name: "Safed Til (1kg)", category: "groceries", unit: "kg",
      packSize: 1, costPrice: 160, sellPrice: 190, currentQty: 3, onOrderQty: 0,
      supplier: { id: ID.supplier, name: "Gupta Traders", leadDays: 2 },
      sales30d: 15, avgDailySales: 0.5, daysOfCover: 6, deadStock: false, stockValue: 480 },
    { itemId: ID.gud, name: "Gud (1kg)", category: "groceries", unit: "kg",
      packSize: 1, costPrice: 55, sellPrice: 70, currentQty: 5, onOrderQty: 0,
      supplier: { id: ID.supplier, name: "Gupta Traders", leadDays: 2 },
      sales30d: 18, avgDailySales: 0.6, daysOfCover: 8, deadStock: false, stockValue: 275 },
    { itemId: ID.moongfali, name: "Moongfali (1kg)", category: "groceries", unit: "kg",
      packSize: 1, costPrice: 120, sellPrice: 140, currentQty: 2, onOrderQty: 0,
      supplier: { id: ID.supplier, name: "Gupta Traders", leadDays: 2 },
      sales30d: 12, avgDailySales: 0.4, daysOfCover: 5, deadStock: false, stockValue: 240 }],
    deadStockCount: 2, deadStockValue: 9180,
  } satisfies StockResponse,
  regulars: {
    summary: { regulars: 30, missing: 5, moneyAtRisk: 8467, winbackRate: 57 },
    customers: [
      [ID.mehta, "Mehta ji", 26, 3, 12, 1307],
      ["2baf0000-0000-4000-8000-000000000012", "Anjali Deshmukh", 40, 2, 10, 2008],
      ["2baf0000-0000-4000-8000-000000000013", "Rohit Pawar", 24, 3, 20, 1357],
      ["2baf0000-0000-4000-8000-000000000014", "Farhan Shaikh", 20, 4, 15, 2041],
      ["2baf0000-0000-4000-8000-000000000015", "Lakshmi Iyer", 18, 5, 18, 1754],
    ].map(([customerId, name, visitDays, usualGapDays, daysSince, monthlySpend]) => ({
      customerId: String(customerId), name: String(name), visitDays: Number(visitDays),
      usualGapDays: Number(usualGapDays), daysSince: Number(daysSince),
      monthlySpend: Number(monthlySpend), priority: "medium" as const,
      suggestedOffer: { amount: 10, message: `Namaste ${name} ji, aapki kami mehsoos ho rahi hai!` },
      visitTimeline: ["2026-11-01", "2026-11-04", "2026-11-07"], status: "new" as const,
    })),
  } satisfies RegularsResponse,
  restock: {
    festival: { name: "मकर संक्रांति (Makar Sankranti)", date: "2027-01-14", daysLeft: 47, orderBy: "2027-01-03" },
    suppliers: [{ supplierId: ID.supplier, name: "Gupta Traders", items: [
      { itemId: "32030000-0000-4000-8000-000000000004", name: "Moongfali (Peanuts, 1kg)", unit: "kg", currentStock: 2,
        dailyAvg: 0.9, boost: 2.3, suggestedQty: 18, packSize: 1, unitCost: 120,
        lineTotal: 2160, reason: "Roz 0.9 kg × 2.3 × 7 din + buffer → 18 kg" },
      { itemId: ID.item, name: "Safed Til (1kg)", unit: "kg", currentStock: 3,
        dailyAvg: 0.5, boost: 2.9, suggestedQty: 13, packSize: 1, unitCost: 160,
        lineTotal: 2080, reason: "Roz 0.5 kg × 2.9 × 7 din + buffer → 13 kg" },
      { itemId: "32030000-0000-4000-8000-000000000005", name: "Gud (Jaggery, 1kg)", unit: "kg", currentStock: 5,
        dailyAvg: 0.6, boost: 2.2, suggestedQty: 14, packSize: 1, unitCost: 55,
        lineTotal: 770, reason: "Festival demand ke liye 14 kg" },
      { itemId: "32030000-0000-4000-8000-000000000006", name: "Sunflower Oil (1L)", unit: "pouch", currentStock: 24,
        dailyAvg: 2.7, boost: 1, suggestedQty: 14, packSize: 1, unitCost: 135,
        lineTotal: 1890, reason: "Roz 2.7 pouch bikta hai, sirf 8 din ka stock bacha" },
    ], subtotal: 6900 },
    { supplierId: "eeae0000-0000-4000-8000-000000000002", name: "Shree Patang Bhandar", items: [
      { itemId: "32030000-0000-4000-8000-000000000007", name: "Manja Kite Thread (roll)", unit: "roll", currentStock: 4,
        dailyAvg: 0.05, boost: 7.7, suggestedQty: 3, packSize: 1, unitCost: 90,
        lineTotal: 270, reason: "Sankranti demand ke liye 3 roll" },
    ], subtotal: 270 }],
    deadStock: [{ itemId: "32030000-0000-4000-8000-000000000002", name: "Olive Oil (1L)", stock: 9, daysSinceLastSale: 42 },
      { itemId: "32030000-0000-4000-8000-000000000003", name: "Oats (500g)", stock: 18, daysSinceLastSale: 35 }],
    total: 7170, cashAvailable: 12000,
  } satisfies RestockResponse,
  briefing: {
    date: "2026-11-28", text: "नमस्ते, आज की बिक्री 8,450 रुपये रही। पुराना उधार 6,750 रुपये वसूलना बाकी है। कल Deepak Tiwari को याद दिलाएँ।",
    points: [
      { icon: "sales", labelHi: "आज की बिक्री", labelEn: "Today's sales", value: "₹8,450 · +12%" },
      { icon: "sales", labelHi: "आज के पेमेंट", labelEn: "Payments today", value: "40" },
      { icon: "stock", labelHi: "आज सबसे ज़्यादा कमाई", labelEn: "Top item today", value: "Doodh (Milk, 500ml) · ₹1,302" },
      { icon: "udhaar", labelHi: "पुराना उधार", labelEn: "Old dues", value: "₹6,750 · 3 ग्राहक" },
      { icon: "regulars", labelHi: "AI सुझाव बाकी", labelEn: "Pending suggestions", value: "0" },
    ],
    tomorrowAction: { textHi: "Deepak Tiwari को याद दिलाएँ (₹2,100)", textEn: "Remind Deepak Tiwari (₹2,100)", navigateTo: "khata" },
    audioAvailable: false,
  } satisfies BriefingResponse,
  loan: {
    score: 87, label: "Excellent", labelHi: "बहुत अच्छा", eligibleAmount: 195000,
    factors: [
      { name: "Monthly UPI income", nameHi: "महीने की UPI आमदनी", value: "₹2,86,281/mahina", level: "high", explanation: "6 mahine ki ausat aamdani (20/25 ank)" },
      { name: "Steady sales", nameHi: "स्थिर बिक्री", value: "81%", level: "high", explanation: "6 mahine se UPI bikri steady hai (20/25 ank)" },
      { name: "Sales growth", nameHi: "बिक्री में बढ़त", value: "+11.9%", level: "high", explanation: "Pichhle 3 mahine 11.9% zyada (15/15 ank)" },
      { name: "Active days", nameHi: "रोज़ का कारोबार", value: "90/90 din", level: "high", explanation: "90 din payment aaya (20/20 ank)" },
      { name: "Old udhaar", nameHi: "पुराना उधार", value: "₹6,750 (2% aamdani)", level: "high", explanation: "Purana udhaar 2% aamdani (12/15 ank)" },
    ],
    monthlyIncome: [
      { month: "2025-12", amount: 218400 },
      { month: "2026-01", amount: 245100 },
      { month: "2026-02", amount: 229800 },
      { month: "2026-03", amount: 251200 },
      { month: "2026-04", amount: 244500 },
      { month: "2026-05", amount: 258900 },
      { month: "2026-06", amount: 263400 },
      { month: "2026-07", amount: 270100 },
      { month: "2026-08", amount: 268500 },
      { month: "2026-09", amount: 279200 },
      { month: "2026-10", amount: 291840 },
      { month: "2026-11", amount: 262310 },
    ],
    tip: "₹6,750 purana udhaar vasool karein — score +3 ho sakta hai.",
  } satisfies LoanScoreResponse,
};

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function bodyValue(body: BodyInit | null | undefined): Record<string, unknown> {
  if (typeof body !== "string") return {};
  try { return JSON.parse(body) as Record<string, unknown>; } catch { return {}; }
}
function demoProposal(): ProposalView {
  return { id: ID.proposal, type: "winback_offer", typeLabel: "वापसी ऑफ़र",
    title: "Mehta ji के लिए ऑफ़र", reason: "12 दिन से नहीं आए", payload: { offer_amount: 10, message: "Namaste Mehta ji" },
    preview: { message: "Namaste Mehta ji", offerAmount: 10, amount: null, items: null },
    priority: 10, status: "pending", createdBy: "merchant",
    customer: { id: ID.mehta, name: "Mehta ji" }, supplier: null,
    createdAt: now, approvedAt: null, executedAt: null, undoableUntil: null };
}

/** Every documented endpoint has a deterministic, isolated demo response. */
export function getFixture<T>(path: string, method = "GET", body?: BodyInit | null): T | undefined {
  const [pathname, rawQuery = ""] = path.split("?");
  const query = new URLSearchParams(rawQuery);
  const input = bodyValue(body);
  let value: unknown;
  if (method === "GET" && pathname === "/health") value = fixtures.health;
  else if (method === "GET" && pathname === "/llm/test") value = { mock: true, model: "fixture", reply: "नमस्ते", ms: 0 };
  else if (method === "GET" && pathname === "/home/summary") value = fixtures.home;
  else if (method === "GET" && pathname === "/transactions") value = { transactions: payments, nextBefore: null };
  else if (method === "GET" && pathname === "/payments/check") {
    const amount = Number(query.get("amount"));
    const matches = payments.filter((p) => p.amount === amount).map((p) => ({ ...p, verifiedWithPaytm: null }));
    value = { status: matches.length ? "received" : "not_received", verified: false, amount,
      minutes: Number(query.get("minutes") ?? 10), matches, recent: payments };
  } else if (method === "POST" && ["/payments/links", "/payments/demo-link"].includes(pathname)) {
    value = { id: ID.proposal, paytmLinkId: "1795864741353613", shortUrl: "https://example.invalid/mock-paytm/pay/1795864741353613",
      orderId: "MOCK17958647413538249", amount: Number(input.amount ?? 50), purpose: input.purpose ?? "other",
      description: input.description ?? "VyaparAI demo", customerId: input.customerId ?? null,
      proposalId: input.proposalId ?? null, provider: "mock", status: "issued", qrDataUrl: "data:image/png;base64," };
  } else if (method === "POST" && pathname === "/paytm/webhook/link")
    value = { received: true, orderId: "MOCK17958647413538249", status: "SUCCESS", duplicate: false, transactionId: payments[0].id, khataEntryId: null, proposalStatus: null };
  else if (method === "GET" && pathname === "/demo/live") value = "<!doctype html><html><body>VyaparAI Demo data</body></html>";
  else if (method === "GET" && /^\/mock-paytm\/pay\/[^/]+$/.test(pathname)) value = "<!doctype html><html><body>Demo cashier</body></html>";
  else if (method === "POST" && /^\/mock-paytm\/pay\/[^/]+\/complete$/.test(pathname))
    value = { orderId: "MOCK17958647413538249", webhookStatus: 200, webhookResponse: { received: true }, webhookPayload: {} };
  else if (method === "GET" && pathname === "/khata") {
    const search = query.get("search")?.toLowerCase();
    value = { ...fixtures.khata, customers: fixtures.khata.customers
      .filter((c) => !search || c.name.toLowerCase().includes(search))
      .sort((a, b) => query.get("sort") === "highest" ? b.balance - a.balance : b.daysOverdue - a.daysOverdue) };
  } else if (method === "GET" && /^\/khata\/[^/]+$/.test(pathname)) {
    const customer = fixtures.khata.customers.find((c) => c.customerId === decodeURIComponent(pathname.split("/")[2])) ?? fixtures.khata.customers[3];
    value = { customer: { id: customer.customerId, name: customer.name, initials: customer.initials,
      phone: customer.phone, language: "hi", optedIn: true }, balance: customer.balance,
      daysOverdue: customer.daysOverdue, isOld: customer.isOld,
      entries: [{ id: ID.entry, customerId: customer.customerId, type: "credit", amount: customer.balance,
        note: "atta, dal, chawal", source: "voice", undone: false, createdAt: now }] };
  } else if (method === "POST" && pathname === "/khata/entries") {
    const customer = fixtures.khata.customers.find((c) => c.customerId === input.customerId) ?? fixtures.khata.customers[3];
    value = { entry: { id: ID.entry, customerId: customer.customerId, type: input.type ?? "credit",
      amount: Number(input.amount ?? 200), note: input.note ?? null, source: input.source ?? "manual",
      undone: false, createdAt: now }, previousBalance: customer.balance,
      newBalance: customer.balance + (input.type === "payment" ? -1 : 1) * Number(input.amount ?? 200), customerName: customer.name };
  } else if (method === "POST" && /^\/khata\/entries\/[^/]+\/undo$/.test(pathname))
    value = { entry: { id: ID.entry, customerId: ID.suresh, type: "credit", amount: 200,
      note: "Suresh ka 200 udhaar", source: "voice", undone: true, createdAt: now }, newBalance: 450 };
  else if (method === "POST" && /^\/khata\/[^/]+\/remind$/.test(pathname))
    value = { proposalId: ID.proposal, status: "sent", messagePreview: "Namaste Deepak Tiwari ji, ₹2,100 baaki hai." };
  else if (method === "POST" && pathname === "/khata/remind-all") value = { count: 3, proposalIds: [ID.proposal] };
  else if (method === "GET" && pathname === "/customers/search") value = { candidates: fixtures.khata.customers
    .filter((c) => c.name.toLowerCase().includes((query.get("name") ?? "").toLowerCase()))
    .slice(0, 5).map((c) => ({ customerId: c.customerId, name: c.name, initials: c.initials,
      phone: c.phone, balance: c.balance, score: 0 })) };
  else if (method === "POST" && pathname === "/customers") value = { id: ID.suresh,
    name: input.name ?? "Suresh Patil", initials: "SP", phone: input.phone ?? null,
    language: input.language ?? "hi", optedIn: false, createdAt: now };
  else if (method === "GET" && pathname === "/proposals") value = fixtures.proposals;
  else if (method === "GET" && /^\/proposals\/[^/]+$/.test(pathname)) value = demoProposal();
  else if (method === "POST" && /^\/proposals\/[^/]+\/approve$/.test(pathname))
    value = { proposal: { ...(fixtures.proposals.proposals.find((p) => pathname.includes(p.id)) ?? demoProposal()), status: "sent", approvedAt: now, executedAt: now,
      undoableUntil: new Date(Date.now() + 10 * 60_000).toISOString() }, execution: { status: "sent", details: { channel: "whatsapp" } } };
  else if (method === "POST" && /^\/proposals\/[^/]+\/reject$/.test(pathname)) value = { ...demoProposal(), status: "rejected" };
  else if (method === "POST" && /^\/proposals\/[^/]+\/undo$/.test(pathname))
    value = { proposal: { ...demoProposal(), status: "undone" }, undo: { details: { channel: "whatsapp", messageCancelled: true, alreadySent: false, sentAt: null,
      notice: "Message roka gaya, kuch nahi bheja", linksCancelled: 1 } } };
  else if (method === "GET" && pathname === "/regulars") value = fixtures.regulars;
  else if (method === "POST" && pathname === "/regulars/propose") value = { proposalIds: [ID.proposal] };
  else if (method === "GET" && pathname === "/restock") value = fixtures.restock;
  else if (method === "POST" && pathname === "/restock/propose") value = { proposalIds: [ID.proposal] };
  else if (method === "POST" && /^\/restock\/[^/]+\/received$/.test(pathname))
    value = { proposal: { ...demoProposal(), type: "restock_order", status: "done" },
      stock: [{ itemId: ID.item, name: "Safed Til (1kg)", currentQty: 16, onOrderQty: 0 }] };
  else if (method === "GET" && pathname === "/briefing/today/audio") value = { audioBase64: null, mimeType: null, cached: false };
  else if (method === "GET" && pathname === "/briefing/today") value = fixtures.briefing;
  else if (method === "GET" && pathname === "/loan-score") value = fixtures.loan;
  else if (method === "POST" && /^\/dev\/jobs\/[^/]+\/run$/.test(pathname)) {
    const name = pathname.split("/")[3];
    value = name === "briefing" ? { job: name, date: fixtures.briefing.date, text: fixtures.briefing.text,
      tomorrowAction: fixtures.briefing.tomorrowAction, audio: "none" } :
      name === "restockScan" ? { job: name, created: 1, updated: 0,
        proposalIds: [ID.proposal], festival: null, lowStock: ["Sunflower Oil (1L)"] } :
        { job: name, created: 1, proposalIds: [ID.proposal], customers: ["Deepak Tiwari"], skipped: name === "regularsScan" ? 0 : [] };
  } else if (method === "POST" && pathname === "/dev/simulate-visit") value = { transaction: payments[0], wonBack: [] };
  else if (method === "POST" && pathname === "/dev/messages/dispatch") value = { handled: 1 };
  else if (method === "POST" && pathname === "/dev/proposals/test") value = demoProposal();
  else if (method === "GET" && pathname === "/audit") value = {
    entries: [
      {
        id: "a1000000-0000-4000-8000-000000000001",
        actor: "agent",
        actorBadge: { label: "AI Agent", labelHi: "AI एजेंट" },
        action: "proposal_created",
        text: "Sunita Devi के लिए ₹1,200 उधार रिमाइंडर सुझाव बनाया",
        entityType: "proposal",
        entityId: "f63c0000-0000-4000-8000-000000000002",
        createdAt: now,
        ago: "5 min ago",
      },
      {
        id: "a1000000-0000-4000-8000-000000000002",
        actor: "merchant",
        actorBadge: { label: "Merchant", labelHi: "व्यापारी" },
        action: "khata_entry_created",
        text: "Suresh Patil के खाते में ₹200 उधार लिखा",
        entityType: "khata_entry",
        entityId: ID.entry,
        createdAt: now,
        ago: "12 min ago",
      },
    ],
  };
  else if (method === "GET" && pathname === "/stock") value = fixtures.stock;
  else if (method === "POST" && pathname === "/voice/command") {
    const rawText = String(input.text ?? "Suresh ka 200 udhaar likh do");
    const lower = rawText.toLowerCase();
    const lang = input.language === "mr" || input.language === "en" ? input.language : "hi";
    if (lower.includes("aaya") || lower.includes("check")) {
      const amtMatch = lower.match(/\d+/);
      const amt = amtMatch ? Number(amtMatch[0]) : 500;
      const matches = payments.filter((p) => p.amount === amt).map((p) => ({ ...p, verifiedWithPaytm: null }));
      const checkRes = {
        status: matches.length ? ("received" as const) : ("not_received" as const),
        verified: false,
        amount: amt,
        minutes: 10,
        matches,
        recent: payments,
      };
      value = {
        transcript: rawText,
        sttConverted: false,
        language: lang,
        intent: { intent: "payment_check", amount: amt, language: lang, confidence: 0.96 },
        intentSource: "fallback",
        result: { kind: "payment_check", ...checkRes } as VoiceCommandResponse["result"],
        replyText: matches.length
          ? `Haan, ₹${amt} aaya, ${matches[0].name} se.`
          : `Nahi aaya. Saaman mat dena.`,
        replySpeech: matches.length
          ? `हाँ, ${amt} रुपये आए।`
          : `नहीं आया। सामान मत देना।`,
        replyAudioBase64: null,
        replyAudioMimeType: null,
        timings: { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 },
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("becha") || lower.includes("sold") || lower.includes("cash sale")) {
      const qty = Number(lower.match(/\d+/)?.[0] ?? 2);
      const items = [{ itemId: ID.item, name: "Safed Til (1kg)", qty, unit: "kg", lineTotal: qty * 190 }];
      value = {
        transcript: rawText, sttConverted: false, language: lang,
        intent: { intent: "inventory_cash_sale", itemName: "til", amount: qty, language: lang, confidence: 0.9 },
        intentSource: "fallback",
        result: { kind: "inventory_cash_sale", draft: { items, amount: items[0].lineTotal } },
        replyText: `${qty} kg Til, ₹${items[0].lineTotal}. Save karun?`,
        replySpeech: `${qty} किलो तिल, ${items[0].lineTotal} रुपये। सेव करूँ?`,
        replyAudioBase64: null, replyAudioMimeType: null, timings,
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("stock") || lower.includes("bacha")) {
      value = {
        transcript: rawText, sttConverted: false, language: lang,
        intent: { intent: "stock_query", language: lang, confidence: 0.9 }, intentSource: "fallback",
        result: { kind: "stock_query" },
        replyText: "Til 3 kg, Gud 5 kg, Moongfali 2 kg bacha hai. Sankranti se pehle mangwa lijiye.",
        replySpeech: "तिल 3 किलो, गुड़ 5 किलो, मूंगफली 2 किलो बचा है।",
        replyAudioBase64: null, replyAudioMimeType: null, timings,
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("udhaar likho")) {
      value = {
        transcript: rawText, sttConverted: false, language: lang,
        intent: { intent: "khata_entry", entryType: "credit", language: lang, confidence: 0.8 }, intentSource: "fallback",
        result: { kind: "needs_input", missing: "customer", entryType: "credit" },
        replyText: "Kiska udhaar likhna hai, aur kitna?",
        replySpeech: "किसका उधार लिखना है, और कितना?",
        replyAudioBase64: null, replyAudioMimeType: null, timings,
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("kya") || lower.includes("kaise") || lower.includes("?")) {
      value = {
        transcript: rawText, sttConverted: false, language: lang,
        intent: { intent: "ask", language: lang, confidence: 0.7 }, intentSource: "fallback",
        result: { kind: "ask" },
        replyText: "Aaj ki bikri ₹8,450 hai, pichhle hafte se 12% zyada.",
        replySpeech: "आज की बिक्री 8450 रुपये है।",
        replyAudioBase64: null, replyAudioMimeType: null, timings,
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("bika") || lower.includes("bikri") || lower.includes("sales")) {
      value = {
        transcript: rawText,
        sttConverted: false,
        language: lang,
        intent: { intent: "sales_query", language: lang, confidence: 0.95 },
        intentSource: "fallback",
        result: { kind: "sales", todaySales: 8450, todayPaymentsCount: 40, changeVsSameWeekdayLastWeek: 12 },
        replyText: "Aaj ki bikri ₹8,450 hai (40 payments).",
        replySpeech: "आज की बिक्री 8,450 रुपये है।",
        replyAudioBase64: null,
        replyAudioMimeType: null,
        timings: { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 },
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("hisaab") || lower.includes("briefing")) {
      value = {
        transcript: rawText,
        sttConverted: false,
        language: lang,
        intent: { intent: "briefing", language: lang, confidence: 0.95 },
        intentSource: "fallback",
        result: { kind: "navigate", screen: "briefing" },
        replyText: fixtures.briefing.text,
        replySpeech: fixtures.briefing.text,
        replyAudioBase64: null,
        replyAudioMimeType: null,
        timings: { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 },
        navigateTo: "briefing",
      } satisfies VoiceCommandResponse;
    } else if (lower.includes("mangwana") || lower.includes("restock")) {
      value = {
        transcript: rawText,
        sttConverted: false,
        language: lang,
        intent: { intent: "restock_query", language: lang, confidence: 0.95 },
        intentSource: "fallback",
        result: { kind: "navigate", screen: "restock" },
        replyText: "Makar Sankranti ke liye Til, Gud aur Moongfali mangwana hai.",
        replySpeech: "मकर संक्रांति के लिए तिल, गुड़ और मूंगफली मंगवाना है।",
        replyAudioBase64: null,
        replyAudioMimeType: null,
        timings: { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 },
        navigateTo: "restock",
      } satisfies VoiceCommandResponse;
    } else {
      value = {
        transcript: rawText, sttConverted: false,
        language: lang, intent: { intent: "khata_entry", customerName: "Suresh", amount: 200,
          entryType: "credit", language: "hi", confidence: 0.95 }, intentSource: "fallback",
        result: { kind: "khata_draft", customer: { customerId: ID.suresh, name: "Suresh Patil", initials: "SP", phone: "919000000005", balance: 450 },
          candidates: [{ customerId: ID.suresh, name: "Suresh Patil", initials: "SP", phone: "919000000005", balance: 450 }],
          entryType: "credit", amount: 200, currentBalance: 450, newBalancePreview: 650, warning: null,
          save: { method: "POST", path: "/khata/entries", body: { customerId: ID.suresh, type: "credit", amount: 200,
            note: rawText, source: "voice" } } },
        replyText: "Suresh Patil ka ₹200 udhaar likhun?", replySpeech: "Suresh Patil का 200 रुपये उधार लिखूँ?",
        replyAudioBase64: null, replyAudioMimeType: null,
        timings: { sttMs: 0, llmMs: 0, actionMs: 0, ttsMs: 0, totalMs: 0 },
      } satisfies VoiceCommandResponse;
    }
  }
  else if (method === "GET" && pathname === "/inventory") value = fixtures.stock;
  else if (method === "POST" && pathname === "/inventory/cash-sale") {
    const lines = Array.isArray(input.items) ? (input.items as { itemId: string; qty: number }[]) : [];
    const items = lines.map(({ itemId, qty }) => {
      const it = fixtures.stock.items.find((s) => s.itemId === itemId) ?? fixtures.stock.items[0];
      return { itemId: it.itemId, name: it.name, qty, unit: it.unit, lineTotal: qty * it.sellPrice, newStock: Math.max(0, it.currentQty - qty) };
    });
    value = { saleId: ID.sale, amount: items.reduce((a, b) => a + b.lineTotal, 0), items };
  }
  else if (method === "POST" && /^\/inventory\/cash-sale\/[^/]+\/undo$/.test(pathname))
    value = { saleId: pathname.split("/")[3], undone: true };
  else if (method === "GET" && pathname === "/vendors") value = { vendors: [
    { id: ID.supplier, name: "Gupta Traders", phone: "919800000001", language: "hi", leadDays: 2, itemCount: 8 },
    { id: "eeae0000-0000-4000-8000-000000000002", name: "Shree Patang Bhandar", phone: "919800000002", language: "hi", leadDays: 1, itemCount: 2 },
  ] };
  else if (method === "GET" && pathname === "/profile") value = { merchant: {
    id: ID.merchant, shopName: "Sharma Kirana Store", ownerName: "Ramesh Sharma", city: "Mumbai", language: "hi" } };
  else if (method === "POST" && pathname === "/voice/tts") value = { audioBase64: null, mimeType: null, cached: false, ms: 0 };
  return value === undefined ? undefined : clone(value as T);
}
