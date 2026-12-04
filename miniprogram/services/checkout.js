const CHECKOUT_KEY = "BEAUTY_CHECKOUT_V1";

function createClientRequestId() {
  return "order_" + Date.now() + "_" + Math.random().toString(36).slice(2, 12);
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length) {
    return [];
  }
  const quantities = new Map();
  for (const item of items) {
    const productId = String(item && item.productId || "").trim();
    const quantity = Number(item && item.quantity);
    if (!productId || !Number.isSafeInteger(quantity) || quantity < 1) {
      return [];
    }
    const total = (quantities.get(productId) || 0) + quantity;
    if (!Number.isSafeInteger(total)) return [];
    quantities.set(productId, total);
  }
  return Array.from(quantities, ([productId, quantity]) => ({ productId, quantity }));
}

function pendingRequests(checkout) {
  if (checkout && checkout.pendingRequests !== undefined && !Array.isArray(checkout.pendingRequests)) {
    throw new Error("结算缓存异常，请查看订单后联系客服");
  }
  const list = Array.isArray(checkout && checkout.pendingRequests) ? checkout.pendingRequests.slice() : [];
  if (list.some((item) => !item || typeof item.clientRequestId !== "string" || !item.clientRequestId.trim()
    || item.clientRequestId.length > 100 || !normalizeItems(item.items).length)) throw new Error("结算缓存异常，请查看订单后联系客服");
  if (checkout && checkout.pending === true && (typeof checkout.clientRequestId !== "string"
    || !checkout.clientRequestId.trim() || checkout.clientRequestId.length > 100 || !normalizeItems(checkout.items).length)) {
    throw new Error("结算缓存异常，请查看订单后联系客服");
  }
  if (checkout && checkout.pending === true && checkout.clientRequestId
    && !list.some((item) => item.clientRequestId === checkout.clientRequestId)) {
    list.push({ clientRequestId: checkout.clientRequestId, items: checkout.items });
  }
  return list;
}

function sameItems(left, right) {
  const a = normalizeItems(left);
  const b = normalizeItems(right);
  if (a.length !== b.length) return false;
  const quantities = new Map(a.map((item) => [item.productId, item.quantity]));
  return b.every((item) => quantities.get(item.productId) === item.quantity);
}

function saveCheckout(mode, items) {
  if (mode !== "cart" && mode !== "buyNow") {
    return null;
  }
  const normalizedItems = normalizeItems(items);
  if (!normalizedItems.length) {
    return null;
  }
  const stored = wx.getStorageSync(CHECKOUT_KEY);
  const pending = pendingRequests(stored);
  const match = pending.find((item) => sameItems(item.items, normalizedItems));
  const checkout = {
    mode,
    items: normalizedItems,
    createdAt: Date.now(),
    clientRequestId: match ? match.clientRequestId : createClientRequestId(),
    pending: !!match,
    pendingRequests: pending
  };
  wx.setStorageSync(CHECKOUT_KEY, checkout);
  return checkout;
}

function getCheckout(throwOnError = false) {
  try {
    const checkout = wx.getStorageSync(CHECKOUT_KEY);
    if (!checkout || typeof checkout !== "object") {
      return null;
    }
    const items = normalizeItems(checkout.items);
    if ((checkout.mode !== "cart" && checkout.mode !== "buyNow") || !items.length) {
      return null;
    }
    pendingRequests(checkout);
    let clientRequestId = typeof checkout.clientRequestId === "string" ? checkout.clientRequestId.trim() : "";
    if (!clientRequestId || clientRequestId.length > 100) {
      clientRequestId = createClientRequestId();
      // Upgrade a checkout saved by an older version before allowing submit.
      wx.setStorageSync(CHECKOUT_KEY, Object.assign({}, checkout, { clientRequestId }));
    }
    return {
      mode: checkout.mode,
      items,
      createdAt: Number(checkout.createdAt) || 0,
      clientRequestId,
      pending: checkout.pending === true
    };
  } catch (error) {
    if (throwOnError) throw error;
    return null;
  }
}

function setCheckoutPending(clientRequestId, pending) {
  const checkout = wx.getStorageSync(CHECKOUT_KEY);
  if (!checkout || (pending && checkout.clientRequestId !== clientRequestId)) throw new Error("结算状态已变化，请重新确认订单");
  const requests = pendingRequests(checkout).filter((item) => item.clientRequestId !== clientRequestId);
  if (pending) requests.push({ clientRequestId, items: checkout.items });
  const update = { pendingRequests: requests };
  if (checkout.clientRequestId === clientRequestId) update.pending = pending === true;
  wx.setStorageSync(CHECKOUT_KEY, Object.assign({}, checkout, update));
}

function clearCheckout(expectedRequestId) {
  try {
    if (!expectedRequestId) { wx.removeStorageSync(CHECKOUT_KEY); return; }
    const current = wx.getStorageSync(CHECKOUT_KEY);
    if (!current) return;
    const pending = pendingRequests(current).filter((item) => item.clientRequestId !== expectedRequestId);
    if (current.clientRequestId !== expectedRequestId) {
      wx.setStorageSync(CHECKOUT_KEY, Object.assign({}, current, { pendingRequests: pending }));
    } else if (pending.length) wx.setStorageSync(CHECKOUT_KEY, { pendingRequests: pending });
    else wx.removeStorageSync(CHECKOUT_KEY);
  } catch (error) {
    // Failed cleanup must not affect an already-created order.
  }
}

module.exports = {
  CHECKOUT_KEY,
  saveCheckout,
  getCheckout,
  setCheckoutPending,
  clearCheckout
};
