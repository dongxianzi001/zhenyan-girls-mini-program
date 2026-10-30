const ORDER_STATUS = {
  PENDING_PAYMENT: { label: "待付款", type: "warning" },
  PAYMENT_REVIEW: { label: "付款审核中", type: "warning" },
  PAID: { label: "待发货", type: "primary" },
  REFUND_REVIEW: { label: "退款审核中", type: "warning" },
  REFUND_PENDING: { label: "待实际退款", type: "warning" },
  SHIPPED: { label: "待收货", type: "warning" },
  RECEIVED: { label: "已完成", type: "success" },
  CLOSED: { label: "已关闭", type: "info" },
  REFUNDING: { label: "退款中", type: "warning" },
  REFUNDED: { label: "已退款", type: "info" }
};

export function getOrderStatus(status) {
  return ORDER_STATUS[status] || { label: "未知状态", type: "info" };
}

export function getProductTypeLabel(type) {
  return String(type || "").toUpperCase() === "PACKAGE" ? "套餐" : "单品";
}
