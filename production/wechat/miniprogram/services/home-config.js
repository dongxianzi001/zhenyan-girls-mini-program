const DEFAULT_HOME_CONFIG = Object.freeze({
  enabled: true,
  hero: {
    bannerType: "image",
    image: "",
    title: "臻颜少女",
    subtitle: "美丽事业，从一份方案开始",
    buttonText: "查看方案"
  },
  brand: {
    slogan: "专注女性美丽管理",
    description: "打造专业美丽事业方案"
  },
  quickEntries: [
    { type: "scheme", title: "方案商城", icon: "", enabled: true },
    { type: "share", title: "分享邀请", icon: "", enabled: true },
    { type: "team", title: "我的团队", icon: "", enabled: true },
    { type: "orders", title: "我的订单", icon: "", enabled: true }
  ],
  featuredPackages: [],
  brandServices: [
    { title: "正品保障", icon: "" },
    { title: "专业服务", icon: "" },
    { title: "订单追踪", icon: "" }
  ]
});
const cloud = require("../utils/cloud");
const { withTimeout } = require("../utils/timeout");

let cachedConfig = null;
let pendingRequest = null;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function asText(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizeConfig(value) {
  const source = value && typeof value === "object" ? value : {};
  const hero = source.hero || {};
  const brand = source.brand || {};
  const defaultConfig = clone(DEFAULT_HOME_CONFIG);
  return {
    enabled: source.enabled !== false,
    hero: {
      bannerType: hero.bannerType === "template" ? "template" : "image",
      image: asText(hero.image, ""),
      title: asText(hero.title, defaultConfig.hero.title),
      subtitle: asText(hero.subtitle, defaultConfig.hero.subtitle),
      buttonText: asText(hero.buttonText, defaultConfig.hero.buttonText)
    },
    brand: {
      slogan: asText(brand.slogan, defaultConfig.brand.slogan),
      description: asText(brand.description, defaultConfig.brand.description)
    },
    quickEntries: Array.isArray(source.quickEntries) ? source.quickEntries : defaultConfig.quickEntries,
    featuredPackages: Array.isArray(source.featuredPackages) ? source.featuredPackages : [],
    brandServices: Array.isArray(source.brandServices) ? source.brandServices : defaultConfig.brandServices
  };
}

function getHomeConfig(options = {}) {
  if (cachedConfig && !options.refresh) return Promise.resolve(clone(cachedConfig));
  if (pendingRequest) return pendingRequest;
  pendingRequest = withTimeout(cloud.callFunction({ name: "homeConfigApi", data: { action: "getHomeConfig" } }), 12000)
    .then((response) => {
      const result = response && response.result;
      if (!result || !result.success) throw new Error((result && result.message) || "首页配置加载失败");
      cachedConfig = normalizeConfig(result.data);
      return clone(cachedConfig);
    })
    .catch(() => {
      cachedConfig = normalizeConfig();
      return clone(cachedConfig);
    })
    .finally(() => { pendingRequest = null; });
  return pendingRequest;
}

module.exports = { DEFAULT_HOME_CONFIG, getHomeConfig, normalizeConfig };
