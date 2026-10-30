const businessService = require("../../services/business");
const { fenToCompactCurrency } = require("../../utils/money");
const { levelText } = require("../../config/business");

Page({
  data: {
    loading: true,
    error: "",
    identityText: "普通会员",
    settlementText: "普通会员",
    periodText: "本季度",
    quarterPerformanceText: "¥0",
    completionPercent: 0,
    highestReached: false,
    nextLevelText: "区代",
    remainingText: "¥0",
    targets: [],
    permanent: { completed: false, nextLevelText: "区代", metrics: [] }
  },
  onLoad() { this.loadData(); },
  loadData() {
    this.setData({ loading: true, error: "" });
    return businessService.getMyDashboard().then((data) => {
      const profile = data.profile || {};
      const quarter = data.quarterProgress || {};
      const permanent = data.permanentGrowth || {};
      const metrics = (permanent.metrics || []).map((item) => ({
        key: item.key,
        label: item.key === "QUALIFIED_DIRECT_MEMBER" ? "有效直属人数" : item.key === "DIRECT_CITY" ? "直属市代及以上" : "累计团队业绩",
        valueText: item.unit === "FEN" ? fenToCompactCurrency(item.value) : `${item.value || 0}${item.unit || ''}`,
        targetText: item.unit === "FEN" ? fenToCompactCurrency(item.target) : `${item.target || 0}${item.unit || ''}`,
        percent: Number(item.percent) || 0
      }));
      this.setData({
        identityText: levelText(profile.identityLevel),
        settlementText: levelText(quarter.settlementLevel),
        periodText: quarter.periodKey ? String(quarter.periodKey).replace("-Q", "年第") + "季度" : "本季度",
        quarterPerformanceText: fenToCompactCurrency(quarter.performanceFen),
        completionPercent: Number(quarter.completionPercent) || 0,
        highestReached: quarter.highestReached === true,
        nextLevelText: quarter.highestReached ? "最高结算等级" : levelText(quarter.nextLevel),
        remainingText: fenToCompactCurrency(quarter.remainingFen),
        targets: (quarter.targets || []).map((item) => ({ level: item.level, levelText: levelText(item.level), thresholdText: fenToCompactCurrency(item.thresholdFen).replace(/^¥/, ""), rateText: `${Number(item.rateBps || 0) / 100}%`, reached: Number(quarter.performanceFen || 0) >= Number(item.thresholdFen || 0) })),
        permanent: { completed: permanent.completed === true, nextLevelText: levelText(permanent.nextLevel), logic: permanent.logic || "", directEligibleOrderCount: Number(permanent.directEligibleOrderCount) || 0, metrics },
        loading: false
      });
    }).catch((error) => this.setData({ loading: false, error: error.message || "成长数据加载失败" }));
  },
  retry() { return this.loadData(); }
});
