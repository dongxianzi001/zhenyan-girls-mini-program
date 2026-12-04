const assert = require("node:assert/strict");
const Module = require("node:module");

const envId = "zhenyan-test-d2grtc0azb3718b06";
const sameEnvironment = `cloud://${envId}.bucket/products/cover.png`;
const foreignEnvironment = "cloud://cloud1-d0gg4j781065160fc.bucket/products/foreign.png";
const secondary = `cloud://${envId}.bucket/products/secondary.png`;
const httpsCover = "https://fixture.example/cover.png";
const rows = [
  { _id: "cover-in-gallery", detailImages: [], images: [sameEnvironment, secondary, foreignEnvironment] },
  { _id: "main-image", mainImage: secondary },
  { _id: "foreign", coverImage: foreignEnvironment }
];
const batches = [];
const cloud = {
  getCloudEnvironment: () => ({ envId }),
  callFunction: async ({ data }) => ({ result: { success: true, data: data.productId ? rows[0] : { list: rows } } }),
  getTempFileURL: async (fileIds) => {
    batches.push(fileIds);
    return { fileList: [{ fileID: sameEnvironment, status: 0, tempFileURL: httpsCover }] };
  }
};
const original = Module.prototype.require;
let productService;
try {
  Module.prototype.require = function (name) {
    return name === "../utils/cloud" ? cloud : original.apply(this, arguments);
  };
  productService = require("../../miniprogram/services/product");
} finally {
  Module.prototype.require = original;
}
async function main() {
  const { list } = await productService.getProducts();
  assert.deepEqual(batches[0], [sameEnvironment, secondary]);
  assert.deepEqual(list.map((row) => row.coverImageUrl), [httpsCover, secondary, ""]);
  assert.equal(list[0].coverImage, sameEnvironment);
  const detail = await productService.getProductDetail("cover-in-gallery");
  assert.deepEqual(detail.imageUrls, [httpsCover, secondary]);
  assert.ok(batches.every((ids) => !ids.includes(foreignEnvironment)));
  console.log("Product images resolve same-environment covers and galleries without changing stored file IDs");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
