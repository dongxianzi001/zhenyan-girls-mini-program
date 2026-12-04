import { callCloudFunction } from "./cloud";
import { adminEnvironment } from "../config/environment";

const formalActions = new Set(["listProducts", "getProduct", "uploadProductImage", "updateProductImages",
  "ensureOfficialPackages", "updateFormalPackageAvailability"]);
const isFormal = () => adminEnvironment.valid === true && adminEnvironment.environmentName === "production";

async function call(action, data) {
  if (isFormal() && !formalActions.has(action)) {
    throw Object.assign(new Error("正式商品只能使用对应的维护入口"), { code: "PRODUCT_IMAGES_ONLY" });
  }
  return callCloudFunction("adminProductApi", { ...data, action });
}

function checkProductScope(data) {
  if (!data || (data.imagesOnly === true) !== isFormal()) {
    throw Object.assign(new Error("商品服务返回范围不一致，请联系管理员核对部署配置"), { code: "PRODUCT_DOMAIN_MISMATCH" });
  }
  return data;
}

export const listProducts = async (options) => checkProductScope(await call("listProducts", options));
export const getProduct = async (productId) => checkProductScope((await call("getProduct", { productId }))?.product);
export const createProduct = (product) => call("createProduct", { product });
export const updateProduct = (productId, product, expectedStock, expectedPackageItems) => call("updateProduct", { productId, product, expectedStock, expectedPackageItems });
export const updateProductImages = (productId, images, expectedImages) => call("updateProductImages", { productId, images, expectedImages });
export const uploadProductImage = (fileBase64, mimeType) => call("uploadProductImage", { fileBase64, mimeType });
export const setProductEnabled = (productId, enabled) => call("setProductEnabled", { productId, enabled });
export const setProductRecommended = (productId, recommended) => call("setProductRecommended", { productId, recommended });
export const deleteProduct = (productId) => call("deleteProduct", { productId });
export const ensureOfficialPackages = (initialStock) => call("ensureOfficialPackages", { initialStock });
export const updateFormalPackageAvailability = (productId, stock, enabled, expectedStock, expectedEnabled) =>
  call("updateFormalPackageAvailability", { productId, stock, enabled, expectedStock, expectedEnabled });
