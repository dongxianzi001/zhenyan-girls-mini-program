import { callCloudFunction } from "./cloud";

const call = (action, data) => callCloudFunction("adminAgentApi", Object.assign({ action }, data));

export const getAgents = (options) => call("listAgents", options);
export const getV3Agents = (options) => call("listV3Agents", options);
export const getAgentDetail = (userId) => call("getAgentDetail", { userId });
export const getV3AgentDetail = (userId) => call("getV3AgentDetail", { userId });
export const getV3ReferralInfo = (userId) => call("getV3ReferralInfo", { userId, includeReceipt: true });
export const listV3DirectMembers = (userId, options) => call("listV3DirectMembers", Object.assign({ userId }, options));
export const approveManualV3Grade = (userId, targetLevel, effectiveMonth) => call("approveManualV3Grade", { userId, targetLevel, effectiveMonth });
export const processV3MonthlyPromotion = () => call("processV3MonthlyPromotion", {});
export const listManualV3Grades = (userId, options) => call("listManualV3Grades", Object.assign({ userId }, options));
export const getAgentLevelHistory = (userId, options) => call("getLevelHistory", Object.assign({ userId }, options));
export const getAgentPerformanceDetail = (userId, options) => call("getPerformanceDetail", Object.assign({ userId }, options));
