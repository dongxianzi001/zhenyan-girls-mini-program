const { fenToYuan } = require("../utils/money");
const { formatDateTime } = require("../utils/date");
const { ORDER_STATUS, getOrderStatusMeta } = require("../config/order");
const { toViewOrder } = require("./order");
const cloud = require("../utils/cloud");

function callAdminApi(action, data) {
  return cloud.callFunction({
    name: "adminOrderApi",
    data: Object.assign({ action }, data || {})
  }).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "订单管理服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      throw error;
    }
    return result.data;
  });
}

function toAdminListOrder(order) {
  const statusMeta = getOrderStatusMeta(order.status);
  return Object.assign({}, order, {
    statusText: statusMeta.label,
    statusType: statusMeta.type,
    createdAtText: formatDateTime(order.createdAt),
    payAmountYuan: fenToYuan(order.payAmountFen),
    itemSummary: (order.items || []).map((item) => item.name + " x" + item.quantity).join("、")
  });
}

function toAdminDetail(data) {
  const order = toViewOrder(data.order);
  return Object.assign({}, data, {
    order: Object.assign({}, order, {
      canShip: order.status === ORDER_STATUS.PAID
    })
  });
}

function getAdminStatus() {
  return callAdminApi("getAdminStatus");
}

function getOrders(options) {
  return callAdminApi("listOrders", options).then((result) => Object.assign({}, result, {
    list: (result.list || []).map(toAdminListOrder)
  }));
}

function getOrderDetail(orderId) {
  return callAdminApi("getOrder", { orderId }).then(toAdminDetail);
}

function shipOrder(data) {
  return callAdminApi("shipOrder", data).then((result) => ({
    order: toViewOrder(result.order)
  }));
}

module.exports = {
  getAdminStatus,
  getOrders,
  getOrderDetail,
  shipOrder
};
