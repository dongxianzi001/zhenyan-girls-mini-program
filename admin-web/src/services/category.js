import { callCloudFunction } from "./cloud";
const call = (action, data) => callCloudFunction("adminProductApi", Object.assign({ action }, data));
export const listCategories = (options = {}) => call("listCategories", options);
export const createCategory = (category) => call("createCategory", { category });
export const updateCategory = (categoryId, category) => call("updateCategory", { categoryId, category });
export const setCategoryEnabled = (categoryId, enabled) => call("setCategoryEnabled", { categoryId, enabled });
