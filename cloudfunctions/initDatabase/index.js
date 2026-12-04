const { isTestRuntime } = require("./_shared/test-runtime");
const cloud = require("wx-server-sdk");

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const categorySeeds = [
  { name: "护肤", code: "skincare", icon: "", image: "", sort: 40 },
  { name: "彩妆", code: "makeup", icon: "", image: "", sort: 30 },
  { name: "香氛", code: "fragrance", icon: "", image: "", sort: 20 },
  { name: "个护", code: "personal-care", icon: "", image: "", sort: 10 }
];

const productSeeds = [
  { name: "臻润修护面膜", subtitle: "舒缓修护，补水保湿", categoryCode: "skincare", priceFen: 45000, originalPriceFen: 49900, stock: 100, recommended: true, sort: 60, description: "为干燥与脆弱肌肤准备的密集修护面膜，肤感柔润舒适。", tags: ["修护", "补水"] },
  { name: "晨露柔润精华水", subtitle: "轻盈补水，细腻肤感", categoryCode: "skincare", priceFen: 23900, originalPriceFen: 26900, stock: 160, recommended: true, sort: 50, description: "清透水感配方，帮助肌肤维持柔润状态。", tags: ["补水", "柔润"] },
  { name: "云柔净润洁面乳", subtitle: "温和洁净，不易紧绷", categoryCode: "skincare", priceFen: 15900, originalPriceFen: 17900, stock: 200, recommended: false, sort: 40, description: "细腻泡沫带走日常污垢，洁面后保持舒适感。", tags: ["洁面", "温和"] },
  { name: "雾光轻绒唇釉", subtitle: "显色轻盈，柔雾妆感", categoryCode: "makeup", priceFen: 18900, originalPriceFen: 20900, stock: 120, recommended: true, sort: 40, description: "柔雾质地顺滑易涂，呈现自然显色效果。", tags: ["彩妆", "唇妆"] },
  { name: "星纱柔焦粉饼", subtitle: "细腻贴肤，自然修饰", categoryCode: "makeup", priceFen: 26800, originalPriceFen: 29800, stock: 90, recommended: false, sort: 30, description: "轻薄粉体帮助修饰肌肤纹理，打造柔焦妆面。", tags: ["底妆", "柔焦"] },
  { name: "月白花园香氛", subtitle: "清新花香，温柔留香", categoryCode: "fragrance", priceFen: 32900, originalPriceFen: 35900, stock: 80, recommended: true, sort: 30, description: "以轻盈花香为主调，适合日常使用。", tags: ["香氛", "花香"] },
  { name: "丝润清爽身体乳", subtitle: "轻薄易吸收，柔润不黏腻", categoryCode: "personal-care", priceFen: 19800, originalPriceFen: 22800, stock: 140, recommended: false, sort: 20, description: "清爽乳液质地，为身体肌肤带来日常保湿护理。", tags: ["身体护理", "保湿"] }
];

async function ensureCategory(seed, summary) {
  const existing = await db.collection("categories").where({ code: seed.code }).limit(1).get();
  if (existing.data.length) {
    summary.existing += 1;
    return existing.data[0]._id;
  }

  const result = await db.collection("categories").add({
    data: Object.assign({}, seed, {
      enabled: true,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    })
  });
  summary.created += 1;
  return result._id;
}

async function ensureProduct(seed, categoryId, summary) {
  const existing = await db.collection("products").where({ name: seed.name }).limit(1).get();
  if (existing.data.length) {
    summary.existing += 1;
    return;
  }

  const product = Object.assign({}, seed, {
    categoryId,
    coverImage: "",
    images: [],
    salesCount: 0,
    enabled: true,
    productType: "normal",
    createdAt: db.serverDate(),
    updatedAt: db.serverDate()
  });
  delete product.categoryCode;
  await db.collection("products").add({ data: product });
  summary.created += 1;
}

async function ensureSystemSettings(summary) {
  const existing = await db.collection("systemSettings")
    .where({ key: "productConfig" })
    .limit(1)
    .get();
  if (existing.data.length) {
    summary.existing += 1;
    return;
  }
  await db.collection("systemSettings").add({
    data: {
      key: "productConfig",
      value: {},
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    }
  });
  summary.created += 1;
}

exports.main = async (_event = {}, context = {}) => {
  if (!isTestRuntime(process.env, context)) return { success: false, code: "TEST_ENVIRONMENT_REQUIRED", message: "仅允许指定测试环境" };
  return { success: false, code: "LEGACY_INITIALIZER_DISABLED", message: "旧示例初始化入口已停用" };
  /* Historical seed logic remains below for reference only. */
  const summary = {
    categories: { created: 0, existing: 0 },
    products: { created: 0, existing: 0 },
    systemSettings: { created: 0, existing: 0 }
  };

  try {
    const categoryIdByCode = {};
    for (const seed of categorySeeds) {
      categoryIdByCode[seed.code] = await ensureCategory(seed, summary.categories);
    }
    for (const seed of productSeeds) {
      await ensureProduct(seed, categoryIdByCode[seed.categoryCode], summary.products);
    }
    await ensureSystemSettings(summary.systemSettings);
    return { success: true, data: summary };
  } catch (error) {
    console.error("initDatabase failed", error);
    return {
      success: false,
      code: "INIT_FAILED",
      message: "初始化失败，请检查云环境与集合权限"
    };
  }
};
