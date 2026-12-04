import { callCloudFunction } from "./cloud";

const call = (action, data) => callCloudFunction("adminRewardApi", Object.assign({ action }, data));

export const getRewardLedgers = (options) => call("listRewardLedgers", options);
export const getFormalWeeklySettlement = (options) => call("getFormalWeeklySettlement", options);
export const listV3RewardSources = (options) => call("listV3RewardSources", options);
export const getV3PromotionResults = (month, page) => call("getV3PromotionResults", { month, page });
export const processV3SimulatedDirect = (eventId) => call("processV3SimulatedDirect", { eventId });
export const listV3SimulatedDirectRewards = (options) => call("listV3SimulatedDirectRewards", options);
export const listV3SimulatedTeamRewards = (options) => call("listV3SimulatedTeamRewards", options);
export const previewV3NationalSimulation = (month, includeSources) => call("previewV3NationalSimulation", { month, includeSources });
// Progress is stored against the closed receipt month. Restarting the page resumes its verified cursor.
export async function prepareNationalSources(month, active) {
  let previous = -1;
  while (active()) {
    const result = await call("prepareFormalNationalSources", { month });
    if (result.complete) return;
    if (!Number.isSafeInteger(result.checked) || result.checked <= previous) throw new Error("月度来源核对未推进");
    previous = result.checked;
  }
}
export const previewFormalNationalMonth = (month, includeSources, sourcePage, memberId) => call("previewFormalNationalMonth", { month, includeSources, ...(sourcePage ? { sourcePage, memberId } : {}) });
export const previewMonthlyWalletSettlement = (month, kind) => call("previewMonthlyWalletSettlement", { month, kind });
export const postMonthlyWalletSettlement = (month, kind, digest) => call("postMonthlyWalletSettlement", { month, kind, digest });
export const previewV3NationalSales = (month) => call("previewV3NationalSales", { month });
export const getRewardLedgerDetail = (ledgerId) => call("getRewardLedgerDetail", { ledgerId });
export const retryIncompleteOrderRewards = (orderId) => call("retryIncompleteOrderRewards", { orderId });
export const settleRewardLedger = (ledgerId) => call("settleRewardLedger", { ledgerId });
export const exportRewardLedgers = (options) => call("exportRewardLedgers", options);
export const exportWalletRecords = () => call("exportWalletRecords");
export const exportWithdrawRequests = (options) => call("exportWithdrawRequests", options);
export const getBusinessAuditTrail = (payload) => call("getBusinessAuditTrail", payload);
export const processV3SimulatedWeek = (settlementDate) => call("processV3SimulatedWeek", { settlementDate });
export const listV3SimulatedWeeklyPosted = (options) => call("listV3SimulatedWeeklyPosted", options);
export const previewV3SimulatedPeer = (postedId) => call("previewV3SimulatedPeer", { postedId });
export const postV3NationalSimulation = (month) => call("postV3NationalSimulation", { month });
export const getV3NationalSimulation = (month) => call("getV3NationalSimulation", { month });
export const postV3SimulatedPeer = (postedId) => call("postV3SimulatedPeer", { postedId });
export const getWallets = (options) => call("listWallets", options);
export const getWalletDetail = (walletId, options) => call("getWalletDetail", Object.assign({ walletId }, options));
export const adjustWallet = (payload) => call("adjustWallet", payload);
export const getWithdrawRequests = (options) => call("listWithdrawRequests", options);
export const getWithdrawRequestDetail = (withdrawId, scope) => call("getWithdrawRequestDetail", { withdrawId, scope });
export const getWithdrawPayoutProof = (withdrawId) => call("getWithdrawPayoutProof", { withdrawId });
export const startWithdrawReview = (withdrawId) => call("startWithdrawReview", { withdrawId });
export const approveWithdraw = (withdrawId, auditRemark) => call("approveWithdraw", { withdrawId, auditRemark });
export const rejectWithdraw = (withdrawId, auditRemark) => call("rejectWithdraw", { withdrawId, auditRemark });
export const markWithdrawPaid = (payload) => call("markWithdrawPaid", payload);
export const startWithdrawPayment = (withdrawId) => call("startWithdrawPayment", { withdrawId });
export const markWithdrawPaymentFailed = (withdrawId, auditRemark) => call("markWithdrawPaymentFailed", { withdrawId, auditRemark });
export const returnUnpaidWithdrawal = (withdrawId, auditRemark, bankResultRef) => call("returnUnpaidWithdrawal", { withdrawId, auditRemark, bankResultRef, bankResult: "NO_DEBIT" });
export const getRegionAgents = (options) => call("listRegionAgents", options);
export const assignRegionAgent = (payload) => call("assignRegionAgent", payload);
export const deactivateRegionAgent = (payload) => call("deactivateRegionAgent", payload);
export const getQuarterSettlementPeriods = () => call("listQuarterSettlementPeriods");
export const getQuarterSettlementPreview = (periodKey) => call("previewQuarterSettlement", { periodKey });
export const getQuarterSettlements = (periodKey, options) => call("listQuarterSettlements", Object.assign({ periodKey }, options));
export const getQuarterSettlementDetail = (settlementId) => call("getQuarterSettlementDetail", { settlementId });
export const generateQuarterSettlement = (periodKey) => call("generateQuarterSettlement", { periodKey });
export const cancelQuarterSettlement = (settlementId) => call("cancelQuarterSettlement", { settlementId });
export const getReplacementRecords = (options) => call("listReplacementRecords", options);
export const getReplacementRecordDetail = (recordId) => call("getReplacementRecordDetail", { recordId });
export const approveReplacementRecord = (recordId, reviewRemark) => call("approveReplacementRecord", { recordId, reviewRemark });
export const rejectReplacementRecord = (recordId, reviewRemark) => call("rejectReplacementRecord", { recordId, reviewRemark });
