const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("admin-web/src/services/product.js", "utf8")
  .replace(/^import .*$/gm, "").replace(/^export /gm, "");
const adminEnvironment = { valid: true, environmentName: "production" };
const calls = [];
let response;
const context = { adminEnvironment, callCloudFunction: async (name, data) => { calls.push([name, data.action]); return response; } };
vm.runInNewContext(source + "\nthis.product = { listProducts, getProduct, updateProduct, setProductEnabled, updateProductImages };", context);

async function main() {
  const api = context.product;
  response = { list: [{ _id: "legacy" }] };
  await assert.rejects(api.listProducts({ action: "setProductEnabled" }), { code: "PRODUCT_DOMAIN_MISMATCH" });
  assert.equal(calls[0][1], "listProducts");
  response = { product: { _id: "legacy" } };
  await assert.rejects(api.getProduct("legacy"), { code: "PRODUCT_DOMAIN_MISMATCH" });
  await assert.rejects(api.updateProduct("legacy", {}), { code: "PRODUCT_IMAGES_ONLY" });
  await assert.rejects(api.setProductEnabled("legacy", false), { code: "PRODUCT_IMAGES_ONLY" });
  assert.equal(calls.length, 2);
  response = { imagesOnly: true, formalCatalog: false, list: [] };
  assert.equal(await api.listProducts({}), response);
  response = { product: { _id: "formal", imagesOnly: true } };
  assert.equal(await api.getProduct("formal"), response.product);
  await api.updateProductImages("formal", {}, {});
  assert.equal(calls.at(-1)[1], "updateProductImages");

  adminEnvironment.environmentName = "test";
  await assert.rejects(api.getProduct("formal"), { code: "PRODUCT_DOMAIN_MISMATCH" });
  response = { list: [{ _id: "test" }] };
  assert.equal(await api.listProducts({}), response);
  response = { product: { _id: "test" } };
  assert.equal(await api.getProduct("test"), response.product);
  await api.updateProduct("test", {});
  assert.equal(calls.at(-1)[1], "updateProduct");
  console.log("Admin product client rejects mismatched catalogs and legacy mutations in formal runtime");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
