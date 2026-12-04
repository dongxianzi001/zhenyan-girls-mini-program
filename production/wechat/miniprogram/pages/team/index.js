const agentService = require("../../services/agent");
const { fenToYuan } = require("../../utils/money");

const LEVEL_TEXT = { MEMBER: "普通用户", DISTRICT: "区代", CITY: "市代", PROVINCE: "省代" };

function withTimeout(request) {
  let timer;
  const timeout = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error("团队信息加载超时，请重试")), 12000); });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}

Page({
  data: { loading: true, hasLoaded: false, error: "", profile: {}, quarterly: {}, rules: {}, identityText: "普通用户", settlementText: "普通用户", progress: {} },
  openV3Growth() { wx.navigateTo({ url: "/pages/growth-center/index" }); },
  onShow() { if (!this.loadedAt || Date.now() - this.loadedAt > 30000) this.loadAgentInfo({ silent: true }); },
  loadAgentInfo(options) {
    if (this.loadingPromise) return this.loadingPromise;
    const silent = options && options.silent === true && this.data.hasLoaded;
    if (!silent) this.setData({ loading: true, error: "" });
    const request = withTimeout(agentService.getMyAgentInfo()).then((data) => {
      const profile = data.profile || {}; const quarterly = data.quarterly || {}; const rules = data.rules || {};
      const progress = {
        teamYuan: fenToYuan(profile.cumulativeDownlinePerformanceFen || 0),
        quarterTeamYuan: fenToYuan(quarterly.teamPerformanceFen || 0),
        quarterSettlementYuan: fenToYuan(quarterly.downlinePerformanceFen || 0),
        qualifiedDirectMembers: profile.cumulativeUpgradeQualifiedDirectMemberCount || 0,
        directOrders: profile.cumulativeUpgradeDirectValidOrderCount || profile.cumulativeDirectValidOrderCount || 0,
        directCities: profile.directCityAgentCount || 0,
        directMemberTarget: rules.memberToDistrict && rules.memberToDistrict.directValidOrderCount || 0,
        districtTargetYuan: fenToYuan(rules.memberToDistrict && rules.memberToDistrict.cumulativeTeamPerformanceFen || 0),
        cityTargetYuan: fenToYuan(rules.districtToCity && rules.districtToCity.cumulativeTeamPerformanceFen || 0),
        provinceTarget: rules.cityToProvince && rules.cityToProvince.directCityAgentCount || 0
      };
      this.loadedAt = Date.now();
      this.setData({ profile, quarterly, rules, progress, identityText: LEVEL_TEXT[profile.identityLevel] || "普通用户", settlementText: LEVEL_TEXT[profile.settlementLevel] || "普通用户", loading: false, hasLoaded: true, error: "" });
    }).catch((error) => this.setData({ loading: false, error: error.message || "加载失败，请稍后重试" }));
    this.loadingPromise = request;
    return request.finally(() => { this.loadingPromise = null; });
  }
});
