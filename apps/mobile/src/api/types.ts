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

export type ProposalType = "udhaar_reminder" | "winback_offer" | "restock_order" | "loan_nudge";
export type ProposalStatus = "pending" | "approved" | "rejected" | "sent" | "done" | "failed" | "undone" | "won_back";

export type ProposalRestockItem = {
  item_id: string;
  name: string;
  qty: number;
  unit?: string;
  cost?: number;
};

export type ProposalView = {
  id: string;
  type: ProposalType;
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

export type VoiceIntent = {
  intent:
    | "khata_entry"
    | "payment_check"
    | "khata_query"
    | "sales_query"
    | "restock_query"
    | "regulars_query"
    | "briefing"
    | "unknown";
  customerName?: string;
  amount?: number;
  entryType?: "credit" | "payment";
  itemName?: string;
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
      missing: "amount" | "customer";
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
  | { kind: "sales"; todaySales: number; changeVsSameWeekdayLastWeek: number | null; todayPaymentsCount: number }
  | { kind: "navigate"; screen: "restock" | "regulars" | "briefing" | "khata" }
  | { kind: "unknown" };

export type VoiceCommandResponse = {
  transcript: string;
  sttConverted: boolean;
  language: AppLanguage;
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
  navigateTo?: "restock" | "regulars" | "briefing" | "khata";
  timings: { sttMs: number; llmMs: number; actionMs: number; ttsMs: number; totalMs: number };
};

export type TtsResponse = {
  audioBase64: string | null;
  mimeType: string | null;
  cached: boolean;
  ms: number;
};
