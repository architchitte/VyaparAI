export type AppLanguage = "hi" | "mr" | "en";

export type ApiErrorPayload = {
  code: string;
  message: string;
  details?: unknown;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type HealthResponse = {
  status: "ok" | "degraded";
  service: string;
  time: string;
  timezone: string;
  database: { ok: boolean; latencyMs: number | null; error?: string };
  mocks: Record<string, boolean>;
  mocksOn: string[];
  demoMerchantId: string | null;
  config: {
    supabase: boolean;
    llm: string;
    voice: string;
    paytm: string;
    whatsapp: string;
  };
  whatsapp: { sendDelaySeconds: number; allowlisted: number };
};

export type PaymentView = {
  id: string;
  customerId: string | null;
  name: string;
  isWalkIn: boolean;
  amount: number;
  paidAt: string;
  minutesAgo: number;
  ago: string;
  paymentMode: string | null;
  source: string;
  status: string;
  paytmOrderId: string | null;
};

export type HomeSummary = {
  merchant: { id: string; shopName: string; ownerName: string };
  todaySales: number;
  todayPaymentsCount: number;
  changeVsSameWeekdayLastWeek: number | null;
  sameWeekdayLastWeekSales: number;
  sparkline: {
    today: { hour: number; amount: number }[];
    last7Days: { date: string; amount: number }[];
  };
  latestPayments: Pick<PaymentView, "id" | "name" | "isWalkIn" | "amount" | "minutesAgo" | "ago">[];
  pendingSuggestions: number;
};

export type PaymentCheckStatus = "received" | "pending" | "not_received" | "failed";

export type PaymentCheckResponse = {
  status: PaymentCheckStatus;
  verified: boolean;
  amount: number;
  minutes: number;
  matches: (PaymentView & { verifiedWithPaytm: boolean | null })[];
  recent: PaymentView[];
};

export type PaymentLinkResponse = {
  id: string;
  paytmLinkId: string;
  shortUrl: string;
  orderId: string | null;
  amount: number;
  purpose: "udhaar" | "offer" | "other";
  description: string;
  customerId: string | null;
  proposalId: string | null;
  provider: "mock" | "paytm";
  status: string;
  qrDataUrl: string;
};

export type KhataCustomerDue = {
  customerId: string;
  name: string;
  initials: string;
  phone: string | null;
  balance: number;
  daysOverdue: number;
  isOld: boolean;
  oldestUnpaidAt: string | null;
  lastReminderAt: string | null;
};

export type KhataOverview = {
  totalDue: number;
  recoveredThisMonth: number;
  customersWithDues: number;
  customers: KhataCustomerDue[];
};

export type KhataEntryView = {
  id: string;
  customerId: string;
  type: "credit" | "payment";
  amount: number;
  note: string | null;
  source: string;
  undone: boolean;
  createdAt: string;
};

export type CustomerKhataDetail = {
  customer: {
    id: string;
    name: string;
    initials: string;
    phone: string | null;
    language: string;
    optedIn: boolean;
  };
  balance: number;
  daysOverdue: number;
  isOld: boolean;
  entries: KhataEntryView[];
};

export type CustomerCandidate = {
  customerId: string;
  name: string;
  initials: string;
  phone: string | null;
  balance: number;
  score?: number;
};

export type CreateKhataEntryResult = {
  entry: KhataEntryView;
  previousBalance: number;
  newBalance: number;
  customerName: string;
};

export type ProposalType = "udhaar_reminder" | "winback_offer" | "restock_order" | "loan_nudge" | "payment_followup" | "clearance_offer";
export type ProposalCategory = "stock_order" | "festive_restock" | "udhaar" | "payment" | "clearance";
export type ProposalStatus = "pending" | "approved" | "rejected" | "sent" | "done" | "failed" | "undone" | "won_back";

export type ProposalRestockItem = {
  item_id: string;
  name: string;
  qty: number;
  unit?: string;
  cost?: number;
  pack_size?: number;
  unit_cost?: number;
  kind?: "festival" | "regular" | "manual";
  reason?: string;
};

export type ProposalView = {
  id: string;
  type: ProposalType;
  /** U-C contract: server-side category; derived client-side when missing. */
  category?: ProposalCategory | null;
  typeLabel: string;
  title: string;
  reason: string;
  payload: Record<string, unknown>;
  preview: {
    message: string | null;
    offerAmount: number | null;
    amount: number | null;
    items: ProposalRestockItem[] | null;
  };
  priority: number;
  status: ProposalStatus;
  createdBy: string;
  customer: { id: string; name: string | null } | null;
  supplier: { id: string; name: string | null } | null;
  createdAt: string;
  approvedAt: string | null;
  executedAt: string | null;
  undoableUntil: string | null;
};

export type ProposalEdits = {
  message?: string;
  offerAmount?: number;
  items?: { itemId: string; qty: number }[];
};

export type StockItem = {
  itemId: string;
  name: string;
  category: string;
  unit: string;
  packSize: number;
  costPrice: number | null;
  sellPrice: number | null;
  currentQty: number;
  onOrderQty: number;
  supplier: { id: string; name: string; leadDays: number } | null;
  sales30d: number;
  avgDailySales: number;
  daysOfCover: number | null;
  deadStock: boolean;
  stockValue: number;
};

export type StockResponse = {
  items: StockItem[];
  deadStockCount: number;
  deadStockValue: number;
};

export type AuditEntry = {
  id: number;
  actor: "agent" | "merchant" | "system";
  actorBadge: { label: string; labelHi: string; color: string };
  action: string;
  text: string;
  entity: string | null;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
  ago: string;
};

export type ActionType =
  | "stock_query"
  | "stock_adjust"
  | "stock_receive"
  | "inventory_cash_sale"
  | "price_query"
  | "price_update"
  | "add_vendor"
  | "vendor_order"
  | "vendor_query"
  | "add_customer"
  | "update_contact"
  | "khata_entry"
  | "khata_query"
  | "udhaar_reminder"
  | "payment_check"
  | "payment_followup"
  | "sales_query"
  | "summary"
  | "customer_query"
  | "ask"
  | "proposal_list"
  | "proposal_approve"
  | "proposal_reject"
  | "proposal_edit"
  | "confirm"
  | "cancel"
  | "correct"
  | "undo_last"
  | "navigate"
  | "help"
  | "unknown";

export type ActionStatus = "done" | "needs_confirmation" | "needs_info" | "blocked" | "error";

export type NavigateTo =
  | "home"
  | "restock"
  | "regulars"
  | "briefing"
  | "khata"
  | "suggestions"
  | "inventory"
  | "vendors"
  | "loan"
  | "dashboard"
  | "profile"
  | "audit"
  | "payment-check";

export type EditableField = {
  key: string;
  label: string;
  type: "text" | "number" | "boolean" | "items";
  value: unknown;
};

export type DraftView = {
  id: string;
  type: string;
  title?: string;
  preview: Record<string, unknown>;
  editableFields: EditableField[];
  warnings: string[];
  lint?: { ok: boolean; allowlisted?: boolean; note?: string; errors?: string[] };
};

export type ActionChip = { label: string; value: string };

export type AgentActionResult = {
  type: ActionType;
  status: ActionStatus;
  replyText: string;
  replySpeech?: string;
  data?: unknown;
  draft?: DraftView;
  question?: string;
  chips?: ActionChip[];
  navigateTo?: string;
};

export type VoiceRequestContext = {
  screen?: string;
  focusedProposalId?: string | null;
  visibleProposalIds?: string[];
};

export type VoiceIntent = {
  intent:
    | "khata_entry"
    | "payment_check"
    | "khata_query"
    | "sales_query"
    | "restock_query"
    | "regulars_query"
    | "briefing"
    | "inventory_cash_sale"
    | "stock_query"
    | "stock_adjust"
    | "udhaar_reminder"
    | "ask"
    | ActionType;
  customerName?: string;
  amount?: number;
  entryType?: "credit" | "payment";
  itemName?: string;
  items?: Array<{ itemName: string; qty: number; unit?: string }>;
  language: AppLanguage;
  confidence: number;
};

export type KhataDraftResult = {
  kind: "khata_draft";
  customer: CustomerCandidate;
  candidates: CustomerCandidate[];
  entryType: "credit" | "payment";
  amount: number;
  currentBalance: number;
  newBalancePreview: number;
  warning: "PAYMENT_EXCEEDS_BALANCE" | null;
  save: {
    method: "POST";
    path: "/khata/entries";
    body: {
      customerId: string;
      type: "credit" | "payment";
      amount: number;
      note: string;
      source: "voice";
    };
  };
};

export type AgentResult =
  | KhataDraftResult
  | {
      kind: "needs_input";
      missing: "amount" | "customer" | "item" | "phone" | "consent";
      entryType?: "credit" | "payment";
      customerName?: string;
      candidates?: CustomerCandidate[];
    }
  | { kind: "customer_not_found"; spokenName: string }
  | ({ kind: "payment_check" } & PaymentCheckResponse)
  | {
      kind: "khata_balance";
      customer: { customerId: string; name: string };
      balance: number;
      daysOverdue: number;
      candidates: CustomerCandidate[];
    }
  | { kind: "khata_total"; totalDue: number; customersWithDues: number }
  | {
      /** Voice "Vedant ko reminder bhejo": send with POST /khata/:customerId/remind after "haan". */
      kind: "reminder_draft";
      customer: { customerId: string; name: string };
      balance: number;
      daysOverdue: number;
      candidates: CustomerCandidate[];
    }
  | {
      kind: "sales";
      todaySales: number;
      changeVsSameWeekdayLastWeek: number | null;
      todayPaymentsCount: number;
      upi?: number;
      cash?: number;
      answer?: string;
      sources?: Array<{ type: string; title: string }>;
    }
  | { kind: "navigate"; screen: NavigateTo }
  | {
      kind: "inventory_cash_sale";
      draft: CashSaleDraft;
      save?: { method: "POST"; path: "/inventory/cash-sale"; body: CashSaleBody };
    }
  | {
      kind: "stock_query";
      items?: Array<{ itemId: string; name: string; stock: number; unit: string; status: "ok" | "low" | "dead" }>;
    }
  | {
      kind: "stock_adjust_draft";
      item: { itemId: string; name: string; currentStock: number; targetStock: number; delta: number; unit: string };
      save: { method: "POST"; path: "/inventory/adjust"; body: InventoryAdjustBody };
    }
  | { kind: "ask"; answer?: string; sources?: Array<{ type: string; title: string }> }
  | { kind: "draft"; draft: DraftView }
  | { kind: "done"; data?: unknown }
  | { kind: "blocked"; reason: string }
  | { kind: "unknown" };

export type CashSaleLine = { itemId: string; name: string; qty: number; unit: string; lineTotal: number };
export type CashSaleDraft = { items: CashSaleLine[]; amount: number };
export type CashSaleBody = { items: { itemId: string; qty: number }[] };
export type CashSaleResult = {
  saleId: string; amount: number;
  items: (CashSaleLine & { newStock: number })[];
};
export type CashSaleUndoResult = { saleId: string; undone: true };
// U-B: dashboard, summary, inventory, vendors, merchant.
export type DashboardToday = {
  sales: { total: number; upi: number; cash: number; count: number; changePct: number | null };
  inventory: { items: number; low: number; dead: number; lowItems: { id: string; name: string; stock: number; unit: string }[] };
  vendors: { count: number };
  khata: { totalDue: number; overdueCount: number };
};
export type SummaryToday = { date: string; text: string; points: { labelHi: string; labelEn: string; value: string }[]; generatedAt: string };
export type SummaryAudio = { audioBase64: string | null; mimeType: string | null };
export type InventoryStatus = "ok" | "low" | "dead";
export type CostTrend = "up" | "down" | "flat";
export type PricingFlags = { bigJump: boolean; marginDrop: boolean; priceDown: boolean };
export type ReceivePricingPreview = {
  oldCost: number;
  newCost: number;
  changePct: number;
  oldAvgCost: number;
  newAvgCost: number;
  oldSellPrice: number | null;
  oldMarginPct: number;
  newMarginPct: number;
  suggestedSellPrice: number | null;
  suggestedMarginPct: number | null;
  capped: boolean;
  mrp: number | null;
  roundTo: number;
  flags: PricingFlags;
};
export type StockPurchase = {
  id: string;
  itemId: string;
  vendorId: string | null;
  vendorName: string | null;
  qty: number;
  unitCost: number;
  totalCost: number;
  source: "voice" | "manual" | "restock_received";
  proposalId: string | null;
  newSellPrice: number | null;
  receivedAt: string;
  undone: boolean;
};
export type PriceHistoryEntry = {
  id: string;
  itemId: string;
  field: "cost" | "sell";
  oldValue: number | null;
  newValue: number;
  reason: string;
  actor: "merchant" | "system";
  purchaseId: string | null;
  createdAt: string;
};
export type InventoryItem = {
  id: string; name: string; category: string; unit: string; packSize: number;
  costPrice: number | null; avgCost: number | null; lastCost: number | null;
  sellPrice: number | null; mrp: number | null; priceRoundTo: number;
  marginPct: number | null; costTrend: CostTrend; costChangePct: number | null;
  vendorId: string | null; vendorName: string | null;
  stock: number; status: InventoryStatus; dailyAvg: number;
};
export type InventoryFilter = "all" | "low" | "dead";
export type InventoryResponse = { items: InventoryItem[]; categories: string[] };
export type InventoryItemBody = {
  name: string; category: string; unit: string; packSize: number;
  costPrice: number; sellPrice: number; mrp?: number | null; priceRoundTo?: number; vendorId: string | null; stock: number;
};
export type InventoryAdjustBody = { itemId: string; delta: number; reason: "restock" | "correction" };
export type ReceiveStockBody = {
  itemId: string;
  qty: number;
  unitCost?: number;
  vendorId?: string | null;
  newSellPrice?: number;
};
export type ReceivePreviewResponse = {
  item: InventoryItem;
  qty: number;
  unitCost: number;
  totalCost: number;
  pricing: ReceivePricingPreview;
};
export type ReceiveStockResponse = {
  item: InventoryItem;
  purchase: StockPurchase;
  pricing: ReceivePricingPreview;
};
export type ItemPriceHistoryResponse = {
  item: InventoryItem;
  history: PriceHistoryEntry[];
  purchases: StockPurchase[];
};
export type ReceivedLineBody = {
  itemId: string;
  qty?: number;
  unitCost?: number;
  newSellPrice?: number;
};
export type Vendor = { id: string; name: string; phone: string | null; language: AppLanguage; leadDays: number; itemCount: number };
export type VendorsResponse = { vendors: Vendor[] };
export type VendorBody = { name: string; phone: string; language?: AppLanguage; leadDays?: number };
export type DeleteResult = { deleted: true; soft?: boolean };
export type Merchant = { id: string; shopName: string; ownerName: string; phone: string; language: AppLanguage };
export type MerchantBody = Omit<Merchant, "id">;

export type VoiceCommandResponse = {
  transcript: string;
  sttConverted: boolean;
  language: AppLanguage;
  sessionId: string;
  actions: AgentActionResult[];
  intent: VoiceIntent;
  intentSource: "llm" | "fallback";
  llmError?: { kind: string; message: string; retryAfterSec?: number };
  result: AgentResult;
  replyText: string;
  replySpeech: string;
  replyAudioBase64: string | null;
  replyAudioMimeType: string | null;
  ttsError?: string;
  ttsSkipped?: "too_long" | "disabled";
  navigateTo?: NavigateTo;
  timings: { sttMs: number; llmMs: number; actionMs: number; ttsMs: number; totalMs: number };
};

export type ConfirmDraftResponse = {
  draftId: string;
  type: string;
  status: "confirmed";
  executed: unknown;
  replyText: string;
  replySpeech: string;
  nextActions?: AgentActionResult[];
};

export type CancelDraftResponse = {
  draftId: string;
  type: string;
  status: "cancelled";
  replyText: string;
  replySpeech: string;
};

export type UndoLastResponse = {
  undone: boolean;
  kind?: string;
  label?: string;
  replyText: string;
  replySpeech: string;
  result?: unknown;
};

export type TtsResponse = {
  audioBase64: string | null;
  mimeType: string | null;
  cached: boolean;
  ms: number;
};

export type LlmTestResponse = { mock: boolean; model: string; reply: string; ms: number };
export type TransactionsResponse = { transactions: PaymentView[]; nextBefore: string | null };
export type UndoKhataEntryResult = { entry: KhataEntryView; newBalance: number };
export type SearchCustomersResponse = { candidates: CustomerCandidate[] };
export type CreateCustomerBody = { name: string; phone?: string; language?: AppLanguage };
export type CreateCustomerResult = {
  id: string; name: string; initials: string; phone: string | null;
  language: AppLanguage; optedIn: boolean; createdAt: string;
};
export type CreateKhataEntryBody = {
  customerId: string; type: "credit" | "payment"; amount: number;
  note?: string; source?: "voice" | "manual";
};
export type ReminderResult = { proposalId: string; status: "sent"; messagePreview: string };
export type RemindAllResult = { count: number; proposalIds: string[] };
export type ProposalsResponse = { proposals: ProposalView[] };
export type ApproveProposalResult = {
  proposal: ProposalView; execution: { status: string; details: Record<string, unknown> };
};
export type UndoProposalResult = {
  proposal: ProposalView;
  undo: { details: { channel?: string; messageCancelled?: boolean; alreadySent?: boolean; sentAt?: string | null; notice?: string; linksCancelled?: number; onOrderReverted?: boolean; [key: string]: unknown } };
};
export type RegularCustomer = {
  customerId: string; name: string; visitDays: number; usualGapDays: number;
  daysSince: number; monthlySpend: number; priority: "high" | "medium" | "low";
  suggestedOffer: { amount: number; message: string };
  visitTimeline: string[]; status: "new" | "pending" | "sent" | "won_back";
};
export type RegularsResponse = {
  summary: { regulars: number; missing: number; moneyAtRisk: number; winbackRate: number };
  customers: RegularCustomer[];
};
export type ProposalIdsResponse = { proposalIds: string[] };
export type RestockItem = {
  itemId: string; name: string; unit: string; currentStock: number; dailyAvg: number;
  boost: number; suggestedQty: number; packSize: number; unitCost: number;
  lineTotal: number; reason: string;
};
export type RestockResponse = {
  festival: { name: string; date: string; daysLeft: number; orderBy: string } | null;
  suppliers: { supplierId: string; name: string; items: RestockItem[]; subtotal: number }[];
  deadStock: { itemId: string; name: string; stock: number; daysSinceLastSale: number }[];
  total: number; cashAvailable: number;
};
export type RestockReceivedResult = {
  proposal: ProposalView;
  stock: { itemId: string; name: string; currentQty: number; onOrderQty: number }[];
  purchases?: { purchase: StockPurchase; pricing: ReceivePricingPreview }[];
};
export type BriefingPoint = {
  icon: "sales" | "udhaar" | "recovered" | "regulars" | "stock" | "festival";
  labelHi: string; labelEn: string; value: string;
};
export type BriefingResponse = {
  date: string; text: string; points: BriefingPoint[];
  tomorrowAction: {
    textHi: string; textEn: string;
    navigateTo: "home" | "khata" | "suggestions" | "stock" | "restock" | "regulars" | "loan";
  };
  audioAvailable: boolean;
};
export type BriefingAudioResponse = { audioBase64: string | null; mimeType: "audio/mpeg" | null; cached: boolean };
export type LoanFactor = {
  name: string; nameHi: string; value: string; level: "high" | "medium" | "low";
  explanation: string;
};
export type LoanScoreResponse = {
  score: number; label: "Excellent" | "Good" | "Fair" | "Weak"; labelHi: string;
  eligibleAmount: number; factors: LoanFactor[];
  monthlyIncome: { month: string; amount: number }[]; tip: string;
};
export type PaymentLinkBody = {
  amount: number; purpose: "udhaar" | "offer" | "other"; customerId?: string;
  description: string; proposalId?: string;
};
export type PaytmWebhookBody = Record<string, string> & { CHECKSUMHASH: string };
export type PaytmWebhookResult = {
  received: boolean; orderId: string; status: "SUCCESS" | "FAILED" | "PENDING";
  duplicate: boolean; transactionId: string | null; khataEntryId: string | null;
  proposalStatus: ProposalStatus | null;
};
export type MockCashierResult = {
  orderId: string; webhookStatus: number;
  webhookResponse: PaytmWebhookResult | Record<string, unknown>;
  webhookPayload: Record<string, string>;
};
export type DevJobName = "restockScan" | "udhaarScan" | "regularsScan" | "briefing";
export type DevJobResult =
  | { job: "udhaarScan"; created: number; proposalIds: string[]; customers: string[]; skipped: string[] }
  | { job: "regularsScan"; created: number; proposalIds: string[]; customers: string[]; skipped: number }
  | { job: "restockScan"; created: number; updated: number; proposalIds: string[]; festival: { name: string; orderBy: string; due: string } | null; lowStock: string[] }
  | { job: "briefing"; date: string; text: string; tomorrowAction: BriefingResponse["tomorrowAction"]; audio: "stored" | "none" | "failed" };
export type SimulateVisitResult = { transaction: PaymentView; wonBack: string[] };
export type DispatchMessagesResult = { handled: number };
export type AuditResponse = { entries: AuditEntry[] };
export type PaymentEvent = {
  transaction: PaymentView; displayName: string; minutesAgo: number;
  verified: boolean; purpose: PaymentLinkResponse["purpose"];
};
export type KhataEvent = {
  customerId: string; customerName?: string; balance: number; entryId: string;
  source?: "auto" | "voice" | "manual"; undone?: true;
};
export type ProposalEvent = {
  proposalId: string; status: ProposalStatus; type?: ProposalType;
  messageStatus?: "sent" | "failed"; reason?: string;
};
export type StockEvent = {
  proposalId: string; items: RestockReceivedResult["stock"];
};
export type InventoryEvent = { itemId?: string };
export type SummaryReadyEvent = { text: string; date?: string };
export type BriefingEvent = {
  date: string; tomorrowAction: BriefingResponse["tomorrowAction"]; audioAvailable: boolean;
};
