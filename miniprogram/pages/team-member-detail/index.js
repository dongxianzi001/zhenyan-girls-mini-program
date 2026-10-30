const businessService = require("../../services/business-data-source");
const { fenToReadableCurrency } = require("../../utils/money");
const { formatDate } = require("../../utils/date");
const { levelText, relationText } = require("../../config/business");

Page({
  data: { loading: true, error: "", targetUserId: "", member: null },
  onLoad(options) {
    const targetUserId = String(options && options.targetUserId || "").trim();
    this.setData({ targetUserId });
    this.loadDetail();
  },
  loadDetail() {
    if (!this.data.targetUserId) return this.setData({ loading: false, error: "成员信息无效" });
    this.setData({ loading: true, error: "" });
    return businessService.getMyTeamMemberDetail({ targetUserId: this.data.targetUserId }).then((result) => {
      const item = result.member || {};
      this.setData({
        loading: false,
        member: Object.assign({}, item, {
          avatarText: String(item.nickname || "用户").slice(0, 1),
          identityText: levelText(item.identityLevel),
          relationText: relationText(item.depth),
          joinedAtText: formatDate(item.boundAt),
          personalPerformanceText: fenToReadableCurrency(item.quarterPersonalPerformanceFen),
          teamPerformanceText: fenToReadableCurrency(item.quarterBusinessPerformanceFen),
          cumulativePersonalPerformanceText: fenToReadableCurrency(item.personalPerformanceFen),
          cumulativeTeamPerformanceText: fenToReadableCurrency(item.cumulativeBusinessPerformanceFen)
        })
      });
    }).catch((error) => this.setData({ loading: false, error: error.message || "成员档案加载失败" }));
  },
  retry() { this.loadDetail(); },
  copyPhone() {
    const phone = this.data.member && this.data.member.contactPhone;
    if (phone) wx.setClipboardData({ data: phone });
  }
});
