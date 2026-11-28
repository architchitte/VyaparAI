import { api, request } from "./client";
import type {
  AppLanguage, CreateCustomerBody, CreateKhataEntryBody, DevJobName,
  PaymentLinkBody, PaytmWebhookBody, ProposalEdits, ProposalStatus, ProposalType,
} from "./types";

// Named functions follow docs/api.md; the legacy `api` facade remains available.
export const getHealth = api.health;
export const testLlm = api.llmTest;
export const getHomeSummary = api.homeSummary;
export const getTransactions = api.transactions;
export const checkPayment = api.checkPayment;
export const createPaymentLink = (body: PaymentLinkBody) => api.createPaymentLink(body);
export const createDemoLink = api.createDemoLink;
export const paytmWebhook = (body: PaytmWebhookBody) => api.paytmWebhook(body);
export const getMockCashier = api.mockCashier;
export const completeMockCashier = api.completeMockCashier;
export const getDemoLive = api.demoLive;
export const getKhata = api.khataOverview;
export const getCustomerKhata = api.customerKhata;
export const addKhataEntry = (body: CreateKhataEntryBody) => api.createKhataEntry(body);
export const undoKhataEntry = api.undoKhataEntry;
export const remindCustomer = api.remindCustomer;
export const remindAll = api.remindAll;
export const searchCustomers = api.searchCustomers;
export const createCustomer = (body: CreateCustomerBody) => api.createCustomer(body);
export const getProposals = (options?: { status?: ProposalStatus; type?: ProposalType; limit?: number }) => api.listProposals(options);
export const getProposal = api.getProposal;
export const approveProposal = (id: string, edits?: ProposalEdits) => api.approveProposal(id, edits);
export const rejectProposal = api.rejectProposal;
export const undoProposal = api.undoProposal;
export const getRegulars = api.regulars;
export const proposeRegulars = api.proposeRegulars;
export const getRestock = api.restock;
export const proposeRestock = api.proposeRestock;
export const receiveRestock = api.restockReceived;
export const getBriefing = api.briefing;
export const getBriefingAudio = api.briefingAudio;
export const getLoanScore = api.loanScore;
export const runDevJob = (name: DevJobName) => api.runDevJob(name);
export const simulateVisit = api.simulateVisit;
export const dispatchMessages = api.dispatchMessages;
export const createTestProposal = api.createTestProposal;
export const getAudit = api.audit;
export const getStock = api.stock;
export const voiceCommand = (
  body:
    | { text: string; language?: AppLanguage; tts?: boolean }
    | { audioUri: string; text?: string; language?: AppLanguage; tts?: boolean },
) =>
  "audioUri" in body
    ? api.voiceAudioCommand(body.audioUri, { language: body.language, text: body.text, tts: body.tts })
    : api.voiceTextCommand(body.text, body.language, body.tts);
export const voiceAudioCommand = api.voiceAudioCommand;
export const tts = api.tts;

/** For a diagnostic server URL when callers need a raw contract operation. */
export const callEndpoint = request;
