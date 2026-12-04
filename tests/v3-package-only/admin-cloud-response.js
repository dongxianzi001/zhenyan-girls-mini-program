const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("admin-web/src/services/cloud.js", "utf8")
  .replace(/^import .*;\s*$/gm, "")
  .replace("export async function", "async function")
  .replace("import.meta.env.DEV", "false");
let response;
const context = {
  cloudApp: { callFunction: async () => response },
  adminEnvironment: { valid: true },
  createCloudFunctionError: (name, data, result) => Object.assign(new Error(result.message), { code: result.code }),
  reportCloudFunctionError() {}
};
vm.createContext(context);
vm.runInContext(source + "\nthis.call = callCloudFunction;", context);

async function main() {
  response = { result: { success: true, data: { productId: "test" } } };
  assert.strictEqual((await context.call("adminProductApi", {})).productId, "test");
  response = { success: false, code: "PRODUCT_STOCK_CHANGED", message: "库存已变化" };
  await assert.rejects(context.call("adminProductApi", {}), { code: "PRODUCT_STOCK_CHANGED", message: "库存已变化" });
  response = { result: { success: false, code: "INVALID_REQUEST", message: "参数无效" } };
  await assert.rejects(context.call("adminProductApi", {}), { code: "INVALID_REQUEST", message: "参数无效" });
  console.log("Admin CloudBase response handling tests passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
