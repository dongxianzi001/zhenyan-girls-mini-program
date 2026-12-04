const assert = require("assert");
const fs = require("fs");
const path = require("path");
const {
  BUSINESS_TYPE, OFFICIAL_PACKAGES, PRODUCT_TYPE, buildPackageOrderSnapshot,
  buildSharePath, isSalesStatus, normalizeProductType, singlePerformanceConfig, singleRewardConfig, validatePackageCheckout
} = require("../../cloudfunctions/shared/product-model");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const principal = OFFICIAL_PACKAGES.find((item) => item.packageCode === "PRINCIPAL");
const partner = OFFICIAL_PACKAGES.find((item) => item.packageCode === "PARTNER");

test("主理人名称正确", () => assert.equal(principal.name, "臻颜少女主理人方案"));
test("合伙人名称正确", () => assert.equal(partner.name, "臻颜少女合伙人方案"));
test("主理人价格为995000分", () => assert.equal(principal.priceFen, 995000));
test("合伙人价格为1990000分", () => assert.equal(partner.priceFen, 1990000));
test("首页查询推荐套餐", () => assert.match(read("miniprogram/pages/home/index.js"), /productType:\s*"PACKAGE"/));
test("V3 商城不销售普通单品", () => { const api = read("cloudfunctions/productApi/index.js"); assert.match(api, /productType:\s*PRODUCT_TYPE\.PACKAGE,\s*economicDomain:\s*"V3"/); assert.match(api, /String\(params\.productType \|\| ""\)\.trim\(\)\.toUpperCase\(\) === PRODUCT_TYPE\.SINGLE/); });
test("销量不接收客户端字段", () => assert.doesNotMatch(read("cloudfunctions/productApi/index.js"), /params\.salesCount/));
test("待付款不计销量", () => assert.equal(isSalesStatus("PENDING_PAYMENT"), false));
test("有效状态计销量", () => ["PAID", "SHIPPED", "RECEIVED"].forEach((status) => assert.equal(isSalesStatus(status), true)));
test("已关闭不计销量", () => assert.equal(isSalesStatus("CLOSED"), false));
test("套餐销量单位为单", () => assert.match(read("miniprogram/services/product.js"), /productType === "PACKAGE" \? "单"/));
test("同一套餐可购买多份", () => assert.equal(validatePackageCheckout([{ productId: "p", quantity: 2 }], { p: { productType: "PACKAGE" } }), true));
test("一单不能包含两个套餐", () => assert.equal(validatePackageCheckout([{ productId: "p", quantity: 1 }, { productId: "q", quantity: 1 }], { p: { productType: "PACKAGE" }, q: { productType: "PACKAGE" } }), false));
test("套餐订单快照完整", () => { const snapshot = buildPackageOrderSnapshot(Object.assign({ _id: "p1" }, principal)); ["businessType", "productType", "productId", "packageCode", "packageName", "packagePriceFen", "packageItemsSnapshot", "totalBoxes", "rewardConfigSnapshot", "performanceConfigSnapshot", "coverImageSnapshot"].forEach((key) => assert.ok(Object.prototype.hasOwnProperty.call(snapshot, key))); assert.equal(snapshot.businessType, BUSINESS_TYPE.PACKAGE_ORDER); });
test("订单快照保留商品奖励与独立的直推资格", () => { const rewardConfig = { directEligible: true, rewardBaseFen: 45000, cityEligible: false, cityRegionRewardFen: 0, provinceEligible: false, provinceRegionRewardFen: 0 }; const performanceConfig = { teamPerformanceEligible: true, agentUpgradeEligible: true, directRecruitEligible: false }; const snapshot = buildPackageOrderSnapshot(Object.assign({ _id: "p-config" }, principal, { rewardConfig, performanceConfig })); assert.deepStrictEqual(snapshot.performanceConfigSnapshot, performanceConfig); assert.deepStrictEqual(snapshot.rewardConfigSnapshot, Object.assign({}, rewardConfig, { cityUmbrellaRewardFen: 0, provinceUmbrellaRewardFen: 0 })); });
test("商品编辑页强制区分现金奖励和业绩资格", () => { const page = read("admin-web/src/views/ProductEditPage.vue"); const api = read("cloudfunctions/adminProductApi/index.js"); ["直属推荐奖励", "市代伞下奖", "省代伞下奖", "团队业绩", "代理晋级", "单品和特殊商品不参与任何现金推荐奖励"].forEach((label) => assert.ok(page.includes(label))); assert.match(page, /v-model="form\.rewardConfig\.directEligible"\s+:disabled="cashRewardLocked \|\| \(officialPackage && form\.rewardConfig\.directEligible\)"/); assert.match(api, /if \(!packageDefault\) \{/); assert.match(api, /cityUmbrellaRewardFen: 0/); });
test("商品编辑解包详情数据并通过管理员云函数上传图片", () => { const service = read("admin-web/src/services/product.js"); const page = read("admin-web/src/views/ProductEditPage.vue"); const api = read("cloudfunctions/adminProductApi/index.js"); assert.match(service, /getProduct = async \(productId\) => \(await call\("getProduct", \{ productId \}\)\)\.product/); assert.match(service, /uploadProductImage/); assert.match(page, /uploadProductImage\(arrayBufferToBase64/); assert.doesNotMatch(page, /cloudApp\.uploadFile/); assert.match(api, /async function uploadProductImage/); assert.match(api, /case "uploadProductImage"/); });
test("homepage package image uses the same primary image as mall cards without cropping", () => { const service = read("miniprogram/services/product.js"); const home = read("miniprogram/pages/home/index.wxml"); const editor = read("admin-web/src/views/ProductEditPage.vue"); const api = read("cloudfunctions/adminProductApi/index.js"); assert.match(service, /const coverImage = String\(source\.coverImage \|\| source\.mainImage \|\| ""\)/); assert.match(home, /item\.coverImage/); assert.match(home, /mode="aspectFit"/); assert.match(home, /item\.packageSummary/); assert.match(editor, /套餐主图 \/ 首页展示图/); assert.match(api, /mainImage: normalizeText/); });
test("主理人套餐不配置旧固定奖励", () => { assert.equal(principal.rewardConfig.rewardBaseFen, 995000); assert.equal(principal.rewardConfig.cityRegionRewardFen, 0); assert.equal(principal.rewardConfig.provinceRegionRewardFen, 0); });
test("合伙人套餐不配置旧固定奖励", () => { assert.equal(partner.rewardConfig.rewardBaseFen, 1990000); assert.equal(partner.rewardConfig.cityRegionRewardFen, 0); assert.equal(partner.rewardConfig.provinceRegionRewardFen, 0); });
test("单品默认不参加直属循环", () => assert.equal(singleRewardConfig().directEligible, false));
test("分享路径带准确商品ID", () => assert.equal(buildSharePath("product-1"), "/pages/product-detail/index?id=product-1"));
test("分享路径携带邀请码", () => assert.equal(buildSharePath("product-1", "ABC1234567"), "/pages/product-detail/index?id=product-1&inviteCode=ABC1234567"));
test("分享邀请只调用保留已有候选的接口", () => { const app = read("miniprogram/app.js"); const api = read("cloudfunctions/referralApi/index.js"); assert.match(app, /referralService\.acceptSharedInvite/); assert.match(api, /case "acceptSharedInvite"[^\n]*preserveExisting: true/); assert.doesNotMatch(app, /referrerUserId\s*=\s*inviteCode/); });
test("已绑定关系不能被分享覆盖", () => assert.match(read("cloudfunctions/referralApi/index.js"), /REFERRAL_ALREADY_BOUND/));
test("分享失败不影响商品加载", () => { const detail = read("miniprogram/pages/product-detail/index.js"); assert.ok(detail.indexOf("acceptInviteFromOptions") < detail.indexOf("loadProduct()")); });
test("套餐不能加入购物车", () => assert.match(read("miniprogram/services/cart.js"), /PACKAGE_CART_NOT_ALLOWED/));
test("未来单品仍可加入购物车", () => assert.equal(normalizeProductType("normal"), PRODUCT_TYPE.SINGLE));
test("购物车提供真实空状态与结算入口", () => { const view = read("miniprogram/pages/cart/index.wxml"); assert.match(view, /暂无商品/); assert.match(view, /去商城/); assert.match(view, /去结算/); });
test("商城支持商品搜索", () => assert.match(read("miniprogram/pages/category/index.js"), /keyword:\s*this\.data\.keyword/));
test("商城支持综合销量价格排序", () => { const view = read("miniprogram/pages/category/index.wxml"); ["综合", "销量", "价格"].forEach((label) => assert.ok(view.includes(label))); });
test("历史订单继续按items解析", () => assert.match(read("miniprogram/services/order.js"), /source\.items \|\| \[\]/));
test("主理人完成业绩使用995000", () => assert.equal(principal.performanceConfig.teamPerformanceEligible && principal.priceFen, 995000));
test("合伙人完成业绩使用1990000", () => assert.equal(partner.performanceConfig.teamPerformanceEligible && partner.priceFen, 1990000));
test("单品默认计入团队业绩与代理晋级", () => assert.deepStrictEqual(singlePerformanceConfig(), { teamPerformanceEligible: true, agentUpgradeEligible: true }));
test("本阶段不生成奖励记录", () => { const files = ["cloudfunctions/orderApi/index.js", "cloudfunctions/productApi/index.js", "cloudfunctions/shared/performance.js"].map(read).join("\n"); assert.doesNotMatch(files, /collection\(["']rewardRecords["']\)/); });

(async () => {
  let passed = 0;
  for (const item of tests) {
    try { await item.fn(); passed += 1; console.log(`PASS ${item.name}`); }
    catch (error) { console.error(`FAIL ${item.name}\n  ${error.stack || error.message}`); }
  }
  console.log(`\nStorefront tests: ${passed}/${tests.length} passed`);
  if (passed !== tests.length) process.exitCode = 1;
})();
