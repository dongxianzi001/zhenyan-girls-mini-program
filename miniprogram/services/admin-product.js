const { fenToYuan } = require("../utils/money");
const cloud = require("../utils/cloud");

function callAdminProductApi(action, data) {
  return cloud.callFunction({
    name: "adminProductApi",
    data: Object.assign({ action }, data || {})
  }).then((response) => {
    const result = response.result || {};
    if (!result.success) {
      const error = new Error(result.message || "商品管理服务暂不可用");
      error.code = result.code || "INTERNAL_ERROR";
      error.adminBusinessError = true;
      throw error;
    }
    return result.data;
  });
}

function toViewProduct(product) {
  return Object.assign({}, product, {
    priceYuan: fenToYuan(product.priceFen),
    originalPriceYuan: fenToYuan(product.originalPriceFen)
  });
}

function getProducts(options) {
  return callAdminProductApi("listProducts", options).then((result) => Object.assign({}, result, {
    list: (result.list || []).map(toViewProduct)
  }));
}

function getProduct(productId) {
  return callAdminProductApi("getProduct", { productId }).then((result) => toViewProduct(result.product));
}

function createProduct(product) {
  return callAdminProductApi("createProduct", { product });
}

function updateProduct(productId, product, expectedStock, expectedPackageItems) {
  return callAdminProductApi("updateProduct", { productId, product, expectedStock, expectedPackageItems });
}

function setProductEnabled(productId, enabled) {
  return callAdminProductApi("setProductEnabled", { productId, enabled });
}

function deleteProduct(productId) {
  return callAdminProductApi("deleteProduct", { productId });
}

function getCategories(options) {
  return callAdminProductApi("listCategories", options);
}

function createCategory(category) {
  return callAdminProductApi("createCategory", { category });
}

function updateCategory(categoryId, category) {
  return callAdminProductApi("updateCategory", { categoryId, category });
}

function setCategoryEnabled(categoryId, enabled) {
  return callAdminProductApi("setCategoryEnabled", { categoryId, enabled });
}

module.exports = {
  getProducts,
  getProduct,
  createProduct,
  updateProduct,
  setProductEnabled,
  deleteProduct,
  getCategories,
  createCategory,
  updateCategory,
  setCategoryEnabled
};
