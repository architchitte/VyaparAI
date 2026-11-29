import { useMutation, useQuery } from "@tanstack/react-query";
import { getApiBaseUrl, getMerchantId } from "../client";
import { queryClient } from "../queryClient";
import * as endpoints from "../endpoints";
import type {
  AppLanguage, CreateCustomerBody, CreateKhataEntryBody, DevJobName,
  PaymentLinkBody, ProposalEdits, ProposalStatus, ProposalType,
  InventoryAdjustBody, InventoryFilter, InventoryItemBody, MerchantBody,
  ReceivedLineBody, ReceiveStockBody, VendorBody, VoiceRequestContext,
} from "../types";

const scoped = (group: string, ...params: unknown[]) =>
  [group, getApiBaseUrl(), getMerchantId(), ...params] as const;

export const queryKeys = {
  health: () => scoped("health"),
  home: () => scoped("home"),
  transactions: (limit = 20, before?: string) => scoped("transactions", limit, before),
  paymentCheck: (amount: number, minutes = 10) => scoped("paymentCheck", amount, minutes),
  khata: (sort: "oldest" | "highest" = "oldest", search?: string) => scoped("khata", sort, search),
  customerKhata: (id: string) => scoped("customerKhata", id),
  customerSearch: (name: string) => scoped("customerSearch", name),
  proposals: (options?: { status?: ProposalStatus; type?: ProposalType; limit?: number }) =>
    scoped("proposals", options?.status, options?.type, options?.limit),
  proposal: (id: string) => scoped("proposals", id),
  regulars: () => scoped("regulars"),
  restock: () => scoped("restock"),
  briefing: () => scoped("briefing"),
  briefingAudio: () => scoped("briefingAudio"),
  loanScore: () => scoped("loanScore"),
  stock: () => scoped("stock"),
  audit: (limit = 40, before?: number) => scoped("audit", limit, before),
  llmTest: () => scoped("llmTest"),
  dashboard: () => scoped("dashboard"),
  inventory: (search?: string, filter?: InventoryFilter, category?: string) => scoped("inventory", search, filter, category),
  itemPriceHistory: (id: string) => scoped("itemPriceHistory", id),
  vendors: () => scoped("vendors"),
  merchant: () => scoped("merchant"),
};

function invalidate(...groups: string[]) {
  for (const group of groups) void queryClient.invalidateQueries({ queryKey: [group] });
}

export function invalidateVoiceData() {
  invalidate(
    "khata",
    "customerKhata",
    "customerSearch",
    "vendors",
    "inventory",
    "itemPriceHistory",
    "dashboard",
    "stock",
    "restock",
    "proposals",
    "regulars",
    "home",
    "briefing",
    "loanScore",
    "transactions",
    "audit",
  );
}

export const useHealth = () => useQuery({ queryKey: queryKeys.health(), queryFn: endpoints.getHealth, refetchInterval: 60_000 });
export const useLlmTest = () => useQuery({ queryKey: queryKeys.llmTest(), queryFn: endpoints.testLlm, enabled: false });
export const useHomeSummary = () => useQuery({ queryKey: queryKeys.home(), queryFn: endpoints.getHomeSummary, refetchInterval: 30_000 });
export const useTransactions = (limit = 20, before?: string) => useQuery({
  queryKey: queryKeys.transactions(limit, before), queryFn: () => endpoints.getTransactions(limit, before), refetchInterval: 30_000,
});
export const usePaymentCheck = (amount: number, minutes = 10) => useQuery({
  queryKey: queryKeys.paymentCheck(amount, minutes), queryFn: () => endpoints.checkPayment(amount, minutes),
  enabled: amount > 0, refetchInterval: 10_000,
});
export const useKhata = (sort: "oldest" | "highest" = "oldest", search?: string) => useQuery({
  queryKey: queryKeys.khata(sort, search), queryFn: () => endpoints.getKhata(sort, search), refetchInterval: 45_000,
});
export const useCustomerKhata = (id: string) => useQuery({
  queryKey: queryKeys.customerKhata(id), queryFn: () => endpoints.getCustomerKhata(id), enabled: !!id,
});
export const useCustomerSearch = (name: string) => useQuery({
  queryKey: queryKeys.customerSearch(name), queryFn: () => endpoints.searchCustomers(name), enabled: !!name.trim(),
});
export const useProposals = (options?: { status?: ProposalStatus; type?: ProposalType; limit?: number }) => useQuery({
  queryKey: queryKeys.proposals(options), queryFn: () => endpoints.getProposals(options), refetchInterval: 20_000,
});
export const useProposal = (id: string) => useQuery({
  queryKey: queryKeys.proposal(id), queryFn: () => endpoints.getProposal(id), enabled: !!id,
});
export const useRegulars = () => useQuery({ queryKey: queryKeys.regulars(), queryFn: endpoints.getRegulars, refetchInterval: 120_000 });
export const useRestock = () => useQuery({ queryKey: queryKeys.restock(), queryFn: endpoints.getRestock, refetchInterval: 120_000 });
export const useBriefing = () => useQuery({ queryKey: queryKeys.briefing(), queryFn: () => endpoints.getBriefing(), refetchInterval: 60_000 });
export const useBriefingAudio = (enabled = false) => useQuery({ queryKey: queryKeys.briefingAudio(), queryFn: endpoints.getBriefingAudio, enabled });
export const useLoanScore = () => useQuery({ queryKey: queryKeys.loanScore(), queryFn: () => endpoints.getLoanScore(), staleTime: 3_600_000 });
export const useStock = () => useQuery({ queryKey: queryKeys.stock(), queryFn: endpoints.getStock, refetchInterval: 120_000 });
export const useAudit = (limit = 40, before?: number) => useQuery({
  queryKey: queryKeys.audit(limit, before), queryFn: () => endpoints.getAudit(limit, before), refetchInterval: 60_000,
});

// Mutations never retry automatically: a lost response may follow a successful server write.
export const useAddKhataEntry = () => useMutation({
  mutationFn: (body: CreateKhataEntryBody) => endpoints.addKhataEntry(body),
  onSuccess: () => invalidate("khata", "customerKhata", "home", "briefing", "loanScore"),
});
export const useUndoKhataEntry = () => useMutation({
  mutationFn: (id: string) => endpoints.undoKhataEntry(id),
  onSuccess: () => invalidate("khata", "customerKhata", "home", "briefing", "loanScore"),
});
export const useRemindCustomer = () => useMutation({
  mutationFn: (id: string) => endpoints.remindCustomer(id),
  onSuccess: () => invalidate("khata", "customerKhata", "proposals", "home"),
});
export const useRemindAll = () => useMutation({
  mutationFn: endpoints.remindAll,
  onSuccess: () => invalidate("khata", "proposals", "home"),
});
export const useCreateCustomer = () => useMutation({
  mutationFn: (body: CreateCustomerBody) => endpoints.createCustomer(body),
  onSuccess: () => invalidate("customerSearch"),
});
export const useApproveProposal = () => useMutation({
  mutationFn: ({ id, edits }: { id: string; edits?: ProposalEdits }) => endpoints.approveProposal(id, edits),
  onSuccess: () => invalidate("proposals", "home", "regulars", "restock", "stock"),
});
export const useRejectProposal = () => useMutation({
  mutationFn: ({ id, reason }: { id: string; reason?: string }) => endpoints.rejectProposal(id, reason),
  onSuccess: () => invalidate("proposals", "home", "regulars"),
});
export const useUndoProposal = () => useMutation({
  mutationFn: (id: string) => endpoints.undoProposal(id),
  onSuccess: () => invalidate("proposals", "home", "regulars", "restock", "stock"),
});
export const useProposeRegulars = () => useMutation({
  mutationFn: (ids: string[]) => endpoints.proposeRegulars(ids),
  onSuccess: () => invalidate("regulars", "proposals", "home"),
});
export const useProposeRestock = () => useMutation({
  mutationFn: (items: { itemId: string; qty: number }[]) => endpoints.proposeRestock(items),
  onSuccess: () => invalidate("restock", "proposals", "home"),
});
export const useReceiveRestock = () => useMutation({
  mutationFn: (arg: string | { id: string; items?: ReceivedLineBody[] }) =>
    typeof arg === "string" ? endpoints.receiveRestock(arg) : endpoints.receiveRestock(arg.id, arg.items),
  onSuccess: () => invalidate("restock", "stock", "inventory", "itemPriceHistory", "proposals", "home", "briefing"),
});
export const useRestockOrder = () => useMutation({
  mutationFn: (body: { vendorId: string; qty: number; itemId?: string; newItem?: { name: string; unit?: string; category?: string } }) =>
    import("../client").then(({ api }) => api.restockOrder(body)),
  onSuccess: () => invalidate("restock", "stock", "inventory", "proposals", "home", "dashboard"),
});
export const useCreatePaymentLink = () => useMutation({ mutationFn: (body: PaymentLinkBody) => endpoints.createPaymentLink(body) });
export const useCreateDemoLink = () => useMutation({ mutationFn: (amount: number) => endpoints.createDemoLink(amount) });
export const useVoiceCommand = () =>
  useMutation({
    mutationFn: (body: { text: string; language?: AppLanguage; tts?: boolean; sessionId?: string; context?: VoiceRequestContext }) =>
      endpoints.voiceCommand(body),
  });
export const useConfirmVoiceDraft = () =>
  useMutation({
    mutationFn: ({ draftId, edits }: { draftId: string; edits?: Record<string, unknown> }) =>
      endpoints.confirmVoiceDraft(draftId, edits),
    onSuccess: invalidateVoiceData,
  });
export const useCancelVoiceDraft = () =>
  useMutation({
    mutationFn: (draftId: string) => endpoints.cancelVoiceDraft(draftId),
  });
export const useUndoLastVoice = () =>
  useMutation({
    mutationFn: (sessionId?: string) => endpoints.undoLastVoice(sessionId),
    onSuccess: invalidateVoiceData,
  });
export const useTts = () => useMutation({ mutationFn: ({ text, language }: { text: string; language?: AppLanguage }) => endpoints.tts(text, language) });
export const useRunDevJob = () => useMutation({
  mutationFn: (name: DevJobName) => endpoints.runDevJob(name),
  onSuccess: () => invalidate("proposals", "home", "regulars", "restock", "briefing"),
});
export const useSimulateVisit = () => useMutation({
  mutationFn: ({ customerId, amount }: { customerId: string; amount?: number }) => endpoints.simulateVisit(customerId, amount),
  onSuccess: () => invalidate("home", "transactions", "regulars", "proposals"),
});
export const useDispatchMessages = () => useMutation({ mutationFn: endpoints.dispatchMessages });
export const useCreateTestProposal = () => useMutation({
  mutationFn: (amount: number) => endpoints.createTestProposal(amount),
  onSuccess: () => invalidate("proposals", "home"),
});

// U-B: dashboard, inventory, vendors, merchant. Every write invalidates the dashboard.
export const useDashboardToday = () => useQuery({ queryKey: queryKeys.dashboard(), queryFn: endpoints.getDashboardToday, refetchInterval: 30_000 });
export const useInventory = (search?: string, filter: InventoryFilter = "all", category?: string) => useQuery({
  queryKey: queryKeys.inventory(search, filter, category),
  queryFn: () => endpoints.getInventory({ search, filter, category }),
  placeholderData: (prev) => prev,
});
export const useVendors = () => useQuery({ queryKey: queryKeys.vendors(), queryFn: endpoints.getVendors });
export const useMerchant = () => useQuery({ queryKey: queryKeys.merchant(), queryFn: endpoints.getMerchant });

const afterInventory = () => invalidate("inventory", "itemPriceHistory", "dashboard", "stock", "restock", "briefing");
export const useItemPriceHistory = (id: string) => useQuery({
  queryKey: queryKeys.itemPriceHistory(id),
  queryFn: () => endpoints.getItemPriceHistory(id),
  enabled: !!id,
});
export const useCreateItem = () => useMutation({ mutationFn: (b: InventoryItemBody) => endpoints.createItem(b), onSuccess: afterInventory });
export const useUpdateItem = () => useMutation({
  mutationFn: ({ id, body }: { id: string; body: Partial<InventoryItemBody> }) => endpoints.updateItem(id, body), onSuccess: afterInventory,
});
export const useDeleteItem = () => useMutation({ mutationFn: (id: string) => endpoints.deleteItem(id), onSuccess: afterInventory });
export const useAdjustStock = () => useMutation({ mutationFn: (b: InventoryAdjustBody) => endpoints.adjustStock(b), onSuccess: afterInventory });
export const usePreviewReceiveStock = () => useMutation({ mutationFn: (b: ReceiveStockBody) => endpoints.previewReceiveStock(b) });
export const useReceiveStock = () => useMutation({ mutationFn: (b: ReceiveStockBody) => endpoints.receiveStock(b), onSuccess: afterInventory });
export const useUndoReceiveStock = () => useMutation({ mutationFn: (purchaseId: string) => endpoints.undoReceiveStock(purchaseId), onSuccess: afterInventory });
export const useUpdateItemSellPrice = () => useMutation({
  mutationFn: ({ itemId, sellPrice, reason }: { itemId: string; sellPrice: number; reason?: string }) =>
    endpoints.updateItemSellPrice(itemId, sellPrice, reason),
  onSuccess: afterInventory,
});

const afterVendors = () => invalidate("vendors", "inventory", "dashboard");
export const useCreateVendor = () => useMutation({ mutationFn: (b: VendorBody) => endpoints.createVendor(b), onSuccess: afterVendors });
export const useUpdateVendor = () => useMutation({
  mutationFn: ({ id, body }: { id: string; body: Partial<VendorBody> }) => endpoints.updateVendor(id, body), onSuccess: afterVendors,
});
export const useDeleteVendor = () => useMutation({ mutationFn: (id: string) => endpoints.deleteVendor(id), onSuccess: afterVendors });

export const useUpdateMerchant = () => useMutation({
  mutationFn: (b: Partial<MerchantBody>) => endpoints.updateMerchant(b), onSuccess: () => invalidate("merchant", "dashboard", "home"),
});
