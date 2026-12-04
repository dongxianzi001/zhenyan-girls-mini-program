const { legacyWhere } = require("./legacy-commerce-scope");
function createInventoryError(code, message) {
  const error = new Error(message);
  error.isInventoryError = true;
  error.code = code;
  return error;
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) {
    throw createInventoryError("INVALID_QUANTITY", "商品数量无效");
  }
  const quantities = {};
  items.forEach((item) => {
    const productId = String(item && item.productId || "").trim();
    const quantity = Number(item && item.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity < 1) {
      throw createInventoryError("INVALID_QUANTITY", "商品数量无效");
    }
    quantities[productId] = (quantities[productId] || 0) + quantity;
  });
  return Object.keys(quantities).map((productId) => ({
    productId,
    quantity: quantities[productId]
  }));
}

async function checkStock(db, items) {
  const checkedItems = normalizeItems(items);
  const result = [];
  for (const item of checkedItems) {
    const productResult = await db.collection("products").where(legacyWhere(db, { _id: item.productId })).limit(1).get();
    const product = productResult.data[0];
    if (!product) {
      throw createInventoryError("PRODUCT_NOT_FOUND", "商品不存在");
    }
    if (product.enabled !== true) {
      throw createInventoryError("PRODUCT_DISABLED", "商品已下架");
    }
    const stock = Number(product.stock);
    if (!Number.isInteger(stock) || stock < 0 || item.quantity > stock) {
      throw createInventoryError("INSUFFICIENT_STOCK", "商品库存不足");
    }
    result.push({
      productId: product._id,
      quantity: item.quantity,
      stock
    });
  }
  return result;
}

// Future stock deduction must be implemented with a server-side transaction
// or conditional atomic update after payment has been verified.
module.exports = { checkStock };
