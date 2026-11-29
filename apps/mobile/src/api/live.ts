import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { MERCHANT_ID, USE_MOCK_API } from "@/config/env";
import { getApiBaseUrl } from "./client";
import { queryClient } from "./queryClient";
import type { BriefingEvent, InventoryEvent, KhataEvent, PaymentEvent, ProposalEvent, StockEvent, SummaryReadyEvent } from "./types";

export function useLiveEvents(options: { merchantId?: string | null; apiUrl?: string; disabled?: boolean } = {}) {
  const apiUrl = options.apiUrl ?? getApiBaseUrl();
  const merchantId = options.merchantId ?? MERCHANT_ID;
  const disabled = options.disabled ?? USE_MOCK_API;
  const scope = `${apiUrl}|${merchantId ?? ""}|${disabled ? "demo" : "live"}`;
  const [connection, setConnection] = useState<{ scope: string; connected: boolean }>({ scope, connected: false });
  const [payment, setPayment] = useState<{ scope: string; value: PaymentEvent; at: number } | null>(null);
  const [proposal, setProposal] = useState<{ scope: string; value: ProposalEvent } | null>(null);
  const [khata, setKhata] = useState<{ scope: string; value: KhataEvent } | null>(null);
  const [summary, setSummary] = useState<{ scope: string; value: SummaryReadyEvent; at: number } | null>(null);
  const [eventState, setEventState] = useState<{ scope: string; type: string; at: number } | null>(null);

  useEffect(() => {
    if (disabled) return;
    const socket = io(apiUrl, {
      transports: ["websocket", "polling"], query: merchantId ? { merchantId } : {},
      reconnectionDelay: 2000,
    });
    const invalidate = (...groups: string[]) => {
      for (const group of groups) void queryClient.invalidateQueries({ queryKey: [group] });
    };
    const event = (type: string) => setEventState({ scope, type, at: Date.now() });
    socket.on("connect", () => {
      setConnection({ scope, connected: true });
      if (merchantId) socket.emit("join", { merchantId });
      invalidate("home", "dashboard", "inventory", "vendors", "transactions", "khata", "customerKhata", "proposals", "regulars", "restock", "stock", "briefing", "loanScore");
    });
    socket.on("disconnect", () => setConnection({ scope, connected: false }));
    socket.on("payment:new", (payload: PaymentEvent) => { const at = Date.now(); setPayment({ scope, value: payload, at }); setEventState({ scope, type: "payment:new", at }); invalidate("home", "dashboard", "transactions", "khata", "customerKhata", "proposals", "regulars"); });
    socket.on("payment:failed", (payload: PaymentEvent) => { setPayment({ scope, value: payload, at: Date.now() }); event("payment:failed"); invalidate("transactions"); });
    socket.on("payment:pending", (payload: PaymentEvent) => { setPayment({ scope, value: payload, at: Date.now() }); event("payment:pending"); invalidate("transactions"); });
    socket.on("proposal:updated", (payload: ProposalEvent) => { setProposal({ scope, value: payload }); event("proposal:updated"); invalidate("proposals", "home", "regulars", "restock"); });
    socket.on("khata:updated", (payload: KhataEvent) => { setKhata({ scope, value: payload }); event("khata:updated"); invalidate("khata", "customerKhata", "home", "dashboard", "briefing", "loanScore"); });
    socket.on("stock:updated", (_payload: StockEvent) => { event("stock:updated"); invalidate("stock", "restock", "briefing", "inventory", "dashboard"); });
    socket.on("inventory:updated", (_payload: InventoryEvent) => { event("inventory:updated"); invalidate("inventory", "dashboard", "stock"); });
    socket.on("briefing:ready", (_payload: BriefingEvent) => { event("briefing:ready"); invalidate("briefing"); });
    socket.on("summary:ready", (payload: SummaryReadyEvent) => { setSummary({ scope, value: payload, at: Date.now() }); event("summary:ready"); invalidate("briefing", "briefingAudio"); });
    return () => { socket.disconnect(); setConnection({ scope, connected: false }); };
  }, [apiUrl, disabled, merchantId, scope]);

  return {
    connected: connection.scope === scope && connection.connected,
    latestPayment: payment?.scope === scope ? payment.value : null,
    latestPaymentAt: payment?.scope === scope ? payment.at : null,
    latestProposal: proposal?.scope === scope ? proposal.value : null,
    latestKhata: khata?.scope === scope ? khata.value : null,
    latestSummary: summary?.scope === scope ? summary.value : null,
    latestSummaryAt: summary?.scope === scope ? summary.at : null,
    lastEvent: eventState?.scope === scope ? { type: eventState.type, at: eventState.at } : null,
  };
}
