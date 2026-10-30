const ORDER_STATUS = {
  PENDING_PAYMENT: "PENDING_PAYMENT",
  PAYMENT_REVIEW: "PAYMENT_REVIEW",
  PAID: "PAID",
  REFUND_REVIEW: "REFUND_REVIEW",
  REFUND_PENDING: "REFUND_PENDING",
  SHIPPED: "SHIPPED",
  RECEIVED: "RECEIVED",
  CLOSED: "CLOSED",
  REFUNDING: "REFUNDING",
  REFUNDED: "REFUNDED"
};

const ORDER_STATUS_META = {
  PENDING_PAYMENT: {
    label: "待付款",
    type: "pending",
    note: "等待付款",
    userActions: ["cancel", "pay"]
  },
  PAYMENT_REVIEW: {
    label: "付款审核中",
    type: "pending",
    note: "已提交付款申报，等待运营人员核对到账",
    userActions: []
  },
  PAID: {
    label: "待发货",
    type: "paid",
    note: "等待商家发货",
    userActions: ["requestRefund"]
  },
  REFUND_REVIEW: {
    label: "退款审核中",
    type: "refunding",
    note: "退款申请已提交，订单暂不发货",
    userActions: []
  },
  REFUND_PENDING: {
    label: "退款处理中",
    type: "refunding",
    note: "退款已审核通过，等待运营人员完成实际退款",
    userActions: []
  },
  SHIPPED: {
    label: "待收货",
    type: "shipped",
    note: "商品已发出",
    userActions: ["confirmReceipt"]
  },
  RECEIVED: {
    label: "已完成",
    type: "received",
    note: "交易完成",
    userActions: []
  },
  CLOSED: {
    label: "已关闭",
    type: "closed",
    note: "订单已关闭",
    userActions: []
  },
  REFUNDING: {
    label: "退款中",
    type: "refunding",
    note: "退款处理中",
    userActions: []
  },
  REFUNDED: {
    label: "已退款",
    type: "refunded",
    note: "退款已完成",
    userActions: []
  }
};

const ORDER_STATUS_LABELS = Object.keys(ORDER_STATUS_META).reduce((labels, status) => {
  labels[status] = ORDER_STATUS_META[status].label;
  return labels;
}, {});

function getOrderStatusMeta(status) {
  return ORDER_STATUS_META[status] || {
    label: "未知状态",
    type: "unknown",
    note: "",
    userActions: []
  };
}

module.exports = {
  ORDER_STATUS,
  ORDER_STATUS_META,
  ORDER_STATUS_LABELS,
  getOrderStatusMeta
};
