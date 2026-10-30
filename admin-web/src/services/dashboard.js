import { callCloudFunction } from "./cloud";

export function getDashboardStats() {
  return callCloudFunction("adminOrderApi", { action: "getDashboardStats" });
}

export function getRecentOrders() {
  return callCloudFunction("adminOrderApi", { action: "listOrders", page: 1, pageSize: 6 });
}
