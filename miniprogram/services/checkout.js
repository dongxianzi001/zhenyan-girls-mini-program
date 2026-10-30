const CHECKOUT_KEY = "BEAUTY_CHECKOUT_V1";

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length) {
    return [];
  }
  const quantities = {};
  for (const item of items) {
    const productId = String(item && item.productId || "").trim();
    const quantity = Number(item && item.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1) {
      return [];
    }
    quantities[productId] = (quantities[productId] || 0) + quantity;
  }
  return Object.keys(quantities).map((productId) => ({
    productId,
    quantity: quantities[productId]
  }));
}

function saveCheckout(mode, items) {
  if (mode !== "cart" && mode !== "buyNow") {
    return null;
  }
  const normalizedItems = normalizeItems(items);
  if (!normalizedItems.length) {
    return null;
  }
  const checkout = {
    mode,
    items: normalizedItems,
    createdAt: Date.now()
  };
  wx.setStorageSync(CHECKOUT_KEY, checkout);
  return checkout;
}

function getCheckout() {
  try {
    const checkout = wx.getStorageSync(CHECKOUT_KEY);
    if (!checkout || typeof checkout !== "object") {
      return null;
    }
    const items = normalizeItems(checkout.items);
    if ((checkout.mode !== "cart" && checkout.mode !== "buyNow") || !items.length) {
      return null;
    }
    return {
      mode: checkout.mode,
      items,
      createdAt: Number(checkout.createdAt) || 0
    };
  } catch (error) {
    return null;
  }
}

function clearCheckout() {
  try {
    wx.removeStorageSync(CHECKOUT_KEY);
  } catch (error) {
    // Failed cleanup must not affect an already-created order.
  }
}

module.exports = {
  CHECKOUT_KEY,
  saveCheckout,
  getCheckout,
  clearCheckout
};
