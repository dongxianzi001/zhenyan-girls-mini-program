const messages = {
  ADMIN_FORBIDDEN: "当前账号没有管理权限",
  INVALID_SHIPPING_INFO: "请填写物流公司和物流单号",
  INVALID_ORDER_STATUS: "订单状态已变化，请刷新后重试",
  ORDER_NOT_FOUND: "订单不存在",
  PRODUCT_NOT_FOUND: "商品不存在",
  CATEGORY_CODE_EXISTS: "分类编码已存在",
  INTERNAL_ERROR: "服务暂不可用，请稍后重试"
  ,TRANSACTION_BUSY: "奖励处理暂时繁忙，可重新补偿"
  ,TRANSACTION_CONFLICT: "奖励处理暂时繁忙，可重新补偿"
};

export function friendlyError(error, fallback = "操作失败，请稍后重试") {
  return messages[error && error.code] || (error && error.message) || fallback;
}
