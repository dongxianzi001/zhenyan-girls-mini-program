// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const QUICK_ENTRY_TYPES = ["scheme", "share", "team", "orders"];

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

function toText(value, fallback, maxLength) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, maxLength) : fallback;
}

function toInteger(value, fallback, min, max) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeQuickEntries(value) {
  if (!Array.isArray(value)) return clone(DEFAULT_HOME_CONFIG.quickEntries);
  const seen = new Set();
  return value.reduce((entries, item) => {
    const type = toText(item && item.type, "", 20);
    if (!QUICK_ENTRY_TYPES.includes(type) || seen.has(type)) return entries;
    seen.add(type);
    const fallback = DEFAULT_HOME_CONFIG.quickEntries.find((entry) => entry.type === type);
    entries.push({
      type,
      title: toText(item && item.title, fallback.title, 20),
      icon: toText(item && item.icon, "", 1000),
      enabled: item && item.enabled !== false
    });
    return entries;
  }, []);
}

function normalizeFeaturedPackages(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value.reduce((packages, item, index) => {
    const productId = toText(item && item.productId, "", 100);
    if (!productId || seen.has(productId)) return packages;
    seen.add(productId);
    packages.push({ productId, sort: toInteger(item && item.sort, index + 1, -100000, 100000) });
    return packages;
  }, []).sort((left, right) => left.sort - right.sort);
}

function normalizeBrandServices(value) {
  if (!Array.isArray(value)) return clone(DEFAULT_HOME_CONFIG.brandServices);
  return value.slice(0, 6).reduce((services, item) => {
    const title = toText(item && item.title, "", 20);
    if (title) services.push({ title, icon: toText(item && item.icon, "", 1000) });
    return services;
  }, []);
}

function normalizeHomeConfig(value) {
  const source = value && typeof value === "object" ? value : {};
  const hero = source.hero && typeof source.hero === "object" ? source.hero : {};
  const brand = source.brand && typeof source.brand === "object" ? source.brand : {};
  return {
    enabled: source.enabled !== false,
    hero: {
      bannerType: hero.bannerType === "template" ? "template" : "image",
      image: toText(hero.image, "", 1000),
      title: toText(hero.title, DEFAULT_HOME_CONFIG.hero.title, 40),
      subtitle: toText(hero.subtitle, DEFAULT_HOME_CONFIG.hero.subtitle, 80),
      buttonText: toText(hero.buttonText, DEFAULT_HOME_CONFIG.hero.buttonText, 20)
    },
    brand: {
      slogan: toText(brand.slogan, DEFAULT_HOME_CONFIG.brand.slogan, 40),
      description: toText(brand.description, DEFAULT_HOME_CONFIG.brand.description, 80)
    },
    quickEntries: normalizeQuickEntries(source.quickEntries),
    featuredPackages: normalizeFeaturedPackages(source.featuredPackages),
    brandServices: normalizeBrandServices(source.brandServices)
  };
}

module.exports = { DEFAULT_HOME_CONFIG, QUICK_ENTRY_TYPES, normalizeHomeConfig };
