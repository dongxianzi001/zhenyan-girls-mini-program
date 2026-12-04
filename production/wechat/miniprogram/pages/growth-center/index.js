const referralService = require("../../services/referral");
const { fenToYuan } = require("../../utils/money");
const { levelText } = require("../../config/business");
const { withTimeout } = require("../../utils/timeout");

const NEXT_LEVEL = {
  MEMBER: { label: "区代", requirements: "3 位符合直推资格的直属套餐购买人，且终身业绩 L 达到 10 万元" },
  DISTRICT: { label: "市代", requirements: "在 3 个不同市场培养区代（可间接培养），且终身业绩 L 达到 50 万元" },
  CITY: { label: "省代", requirements: "在 2 个不同市场培养市代（可间接培养），且终身业绩 L 达到 100 万元" }
};
Page({
  data: { loading: true, error: "", identityText: "", lifetimeYuan: "0.00", directCount: 0, qualifiedDirectCount: 0, next: null },
  onLoad() { this.loadData(); },
  onShow() {
    if (this.hasShown) this.loadData();
    this.hasShown = true;
  },
  openReferrals() { wx.navigateTo({ url: "/pages/referral/index" }); },
  openWallet() { wx.navigateTo({ url: "/pages/wallet/index" }); },
  loadData() {
    const revision = this.growthRevision = (this.growthRevision || 0) + 1;
    this.setData({ loading: true, error: "" });
    return withTimeout(referralService.getMyV3Growth(), 12000).then((data) => {
      if (revision !== this.growthRevision) return;
      this.setData({ identityText: levelText(data.identityLevel), lifetimeYuan: fenToYuan(data.lifetimePerformanceFen),
        directCount: data.directCount, qualifiedDirectCount: data.processedQualifiedDirectCount,
        next: NEXT_LEVEL[data.identityLevel] || null, loading: false });
    }).catch((error) => {
      if (revision === this.growthRevision) this.setData({ loading: false, error: error.message || "成长数据加载失败" });
    });
  },
  retry() { return this.loadData(); }
});
