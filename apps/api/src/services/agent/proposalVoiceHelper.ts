/**
 * Thin bridge to keep handle.ts concise while connecting proposalVoice.ts helpers.
 */
import type { MerchantContext } from "../../lib/merchant";
import { listPendingProposalsForVoice, handleProposalApproveVoice, handleProposalRejectVoice, handleProposalEditVoice } from "./proposalVoice";
import type { AgentSessionRecord } from "./sessions";

export { handleProposalApproveVoice, handleProposalRejectVoice, handleProposalEditVoice };

export function handleProposalListVoiceFallback(merchant: MerchantContext, session: AgentSessionRecord) {
  return listPendingProposalsForVoice(merchant, session);
}
