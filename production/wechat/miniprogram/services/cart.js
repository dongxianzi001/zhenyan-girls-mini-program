const CART_KEY = "BEAUTY_CART_V1";
const CART_TAB_INDEX = 2;

function normalizeQuantity(quantity) {
  const value = Number(quantity);
  return Number.isInteger(value) && value >= 1 ? value : 1;
}

function normalizeItem(item) {
  if (!item || typeof item !== "object") {
    return null;
  }
  const productId = String(item.productId || item._id || "").trim();
  const priceFen = Number(item.priceFen);
  if (!productId || !Number.isInteger(priceFen) || priceFen < 0) {
    return null;
  }
  const productType = String(item.productType || "").toUpperCase() === "PACKAGE" ? "PACKAGE" : "SINGLE";
  const saleMode = String(item.saleMode || "").toLowerCase() === "package" ? "package" : (productType === "PACKAGE" ? "plan" : "normal");
  return {
    productId,
    name: String(item.name || ""),
    subtitle: String(item.subtitle || ""),
    coverImage: String(item.coverImage || ""),
    priceFen,
    quantity: normalizeQuantity(item.quantity),
    minPurchaseQuantity: Number.isInteger(Number(item.minPurchaseQuantity)) && Number(item.minPurchaseQuantity) >= 1
      ? Number(item.minPurchaseQuantity) : 1,
    saleMode,
    packageUnit: String(item.packageUnit || "组"),
    packageQuantity: Number.isInteger(Number(item.packageQuantity)) && Number(item.packageQuantity) >= 1 ? Number(item.packageQuantity) : 1,
    minPackageBuy: Number.isInteger(Number(item.minPackageBuy)) && Number(item.minPackageBuy) >= 1 ? Number(item.minPackageBuy) : 1,
    maxPackageBuy: Number.isInteger(Number(item.maxPackageBuy)) && Number(item.maxPackageBuy) >= 1 ? Number(item.maxPackageBuy) : 0,
    selected: item.selected !== false,
    addedAt: Number.isInteger(item.addedAt) ? item.addedAt : Date.now(),
    productType
  };
}

function getMinimumQuantity(item) {
  return item && item.saleMode === "package" ? item.minPackageBuy : item.minPurchaseQuantity;
}

function getMaximumQuantity(item) {
  return item && item.saleMode === "package" ? item.maxPackageBuy : 0;
}

function parseCart(value) {
  let source = value;
  if (typeof value === "string") {
    try {
      source = JSON.parse(value);
    } catch (error) {
      return null;
    }
  }
  if (!Array.isArray(source)) {
    return null;
  }
  const cart = [];
  for (const item of source) {
    const normalized = normalizeItem(item);
    if (!normalized) {
      return null;
    }
    cart.push(normalized);
  }
  return cart;
}

function getCart() {
  try {
    const cart = parseCart(wx.getStorageSync(CART_KEY));
    if (cart !== null) {
      return cart;
    }
  } catch (error) {
    // Local cache should never prevent the cart page from opening.
  }
  try {
    wx.removeStorageSync(CART_KEY);
  } catch (error) {
    // Ignore storage cleanup failures.
  }
  updateTabBarBadge([]);
  return [];
}

function updateTabBarBadge(cart) {
  const count = getCartCount(cart);
  try {
    const app = typeof getApp === "function" ? getApp() : null;
    if (app && app.globalData) app.globalData.cartCount = count;
    const pages = typeof getCurrentPages === "function" ? getCurrentPages() : [];
    const current = pages[pages.length - 1];
    const tabBar = current && current.getTabBar && current.getTabBar();
    if (tabBar && tabBar.setCartCount) tabBar.setCartCount(count);
  } catch (error) {
    // The native badge call below remains the fallback for non-custom tab bars.
  }
  try {
    if (count > 0) {
      wx.setTabBarBadge({
        index: CART_TAB_INDEX,
        text: count > 99 ? "99+" : String(count)
      });
    } else {
      wx.removeTabBarBadge({ index: CART_TAB_INDEX });
    }
  } catch (error) {
    // Badge support differs by runtime; cart persistence must still succeed.
  }
}

function saveCart(cart) {
  const normalized = parseCart(cart);
  const safeCart = normalized === null ? [] : normalized;
  try {
    wx.setStorageSync(CART_KEY, safeCart);
  } catch (error) {
    throw new Error("购物车保存失败");
  }
  updateTabBarBadge(safeCart);
  return safeCart;
}

function addItem(product, quantity) {
  if (String(product && product.productType || "").toUpperCase() === "PACKAGE") {
    const error = new Error("套餐请直接购买，不加入购物车");
    error.code = "PACKAGE_CART_NOT_ALLOWED";
    throw error;
  }
  const item = normalizeItem(Object.assign({}, product, {
    productId: product && (product.productId || product._id),
    quantity,
    selected: true,
    addedAt: Date.now()
  }));
  if (!item) {
    throw new Error("商品信息无效");
  }
  if (item.quantity < getMinimumQuantity(item)) {
    const error = new Error(item.saleMode === "package" ? `该商品最低购买 ${getMinimumQuantity(item)}${item.packageUnit}` : `该商品最低购买数量为 ${getMinimumQuantity(item)}`);
    error.code = item.saleMode === "package" ? "MIN_PACKAGE_BUY_NOT_MET" : "MIN_PURCHASE_QUANTITY_NOT_MET";
    throw error;
  }
  const cart = getCart();
  const index = cart.findIndex((cartItem) => cartItem.productId === item.productId);
  if (index >= 0) {
    const nextQuantity = cart[index].quantity + item.quantity;
    const maximum = getMaximumQuantity(item);
    if (maximum && nextQuantity > maximum) {
      const error = new Error(`该商品最多购买 ${maximum}${item.packageUnit}`);
      error.code = "MAX_PACKAGE_BUY_EXCEEDED";
      throw error;
    }
    cart[index].quantity = nextQuantity;
    cart[index].name = item.name;
    cart[index].subtitle = item.subtitle;
    cart[index].coverImage = item.coverImage;
    cart[index].priceFen = item.priceFen;
    cart[index].minPurchaseQuantity = item.minPurchaseQuantity;
    cart[index].saleMode = item.saleMode;
    cart[index].packageUnit = item.packageUnit;
    cart[index].packageQuantity = item.packageQuantity;
    cart[index].minPackageBuy = item.minPackageBuy;
    cart[index].maxPackageBuy = item.maxPackageBuy;
    cart[index].selected = true;
  } else {
    cart.push(item);
  }
  return saveCart(cart);
}

function removeItem(productId) {
  return saveCart(getCart().filter((item) => item.productId !== productId));
}

function removeItems(productIds) {
  const ids = {};
  (productIds || []).forEach((productId) => {
    const id = String(productId || "").trim();
    if (id) {
      ids[id] = true;
    }
  });
  return saveCart(getCart().filter((item) => !ids[item.productId]));
}

// Only clear entries which still match what was present at submission time.
function removeUnchangedItems(snapshot, orderedItems) {
  const ordered = new Map((orderedItems || []).map((item) => [item.productId, item.quantity]));
  const before = new Map((snapshot || []).map((item) => [item.productId, JSON.stringify(item)]));
  const current = getCart();
  const remaining = current.filter((item) => !ordered.has(item.productId)
    || ordered.get(item.productId) !== item.quantity
    || before.get(item.productId) !== JSON.stringify(item));
  return remaining.length === current.length ? current : saveCart(remaining);
}

function updateQuantity(productId, quantity) {
  const cart = getCart();
  const item = cart.find((cartItem) => cartItem.productId === productId);
  if (item) {
    const nextQuantity = normalizeQuantity(quantity);
    if (nextQuantity < getMinimumQuantity(item)) {
      const error = new Error(item.saleMode === "package" ? `该商品最低购买 ${getMinimumQuantity(item)}${item.packageUnit}` : `该商品最低购买数量为 ${getMinimumQuantity(item)}`);
      error.code = item.saleMode === "package" ? "MIN_PACKAGE_BUY_NOT_MET" : "MIN_PURCHASE_QUANTITY_NOT_MET";
      throw error;
    }
    const maximum = getMaximumQuantity(item);
    if (maximum && nextQuantity > maximum) {
      const error = new Error(`该商品最多购买 ${maximum}${item.packageUnit}`);
      error.code = "MAX_PACKAGE_BUY_EXCEEDED";
      throw error;
    }
    item.quantity = nextQuantity;
  }
  return saveCart(cart);
}

function setItemSelected(productId, selected) {
  const cart = getCart();
  const item = cart.find((cartItem) => cartItem.productId === productId);
  if (item) item.selected = Boolean(selected);
  return saveCart(cart);
}

function toggleItem(productId) {
  const cart = getCart();
  const item = cart.find((cartItem) => cartItem.productId === productId);
  if (item) {
    item.selected = !item.selected;
  }
  return saveCart(cart);
}

function toggleAll(selected) {
  const cart = getCart().map((item) => Object.assign({}, item, { selected: Boolean(selected) }));
  return saveCart(cart);
}

function clearSelected() {
  return saveCart(getCart().filter((item) => !item.selected));
}

function getSelectedItems(cart) {
  return (cart || getCart()).filter((item) => item.selected);
}

function getSelectedCount(cart) {
  return getSelectedItems(cart).reduce((count, item) => count + item.quantity, 0);
}

function getCartCount(cart) {
  return (cart || getCart()).reduce((count, item) => count + item.quantity, 0);
}

function getCartSummary(cart) {
  const items = cart || getCart();
  const selectedItems = getSelectedItems(items);
  const goodsAmountFen = selectedItems.reduce((total, item) => total + item.priceFen * item.quantity, 0);
  return {
    items,
    selectedItems,
    selectedCount: getSelectedCount(items),
    cartCount: getCartCount(items),
    goodsAmountFen,
    allSelected: items.length > 0 && selectedItems.length === items.length
  };
}

function clearCart() {
  return saveCart([]);
}

module.exports = {
  CART_KEY,
  getCart,
  saveCart,
  addItem,
  removeItem,
  removeItems,
  removeUnchangedItems,
  updateQuantity,
  setItemSelected,
  toggleItem,
  toggleAll,
  clearSelected,
  getSelectedItems,
  getSelectedCount,
  getCartCount,
  getCartSummary,
  clearCart,
  updateTabBarBadge
};
