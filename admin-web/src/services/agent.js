import { callCloudFunction } from "./cloud";

const call = (action, data) => callCloudFunction("adminAgentApi", Object.assign({ action }, data));

export const getAgents = (options) => call("listAgents", options);
export const getAgentDetail = (userId) => call("getAgentDetail", { userId });
export const getAgentLevelHistory = (userId, options) => call("getLevelHistory", Object.assign({ userId }, options));
export const getAgentPerformanceDetail = (userId, options) => call("getPerformanceDetail", Object.assign({ userId }, options));
