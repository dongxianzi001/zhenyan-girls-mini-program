const businessService = require("../../services/business-data-source");
const { fenToReadableCurrency, fenToCompactCurrency } = require("../../utils/money");
const { formatDate } = require("../../utils/date");
const { levelText, relationText } = require("../../config/business");

const STATUS_OPTIONS = [{ value: "", label: "全部状态" }, { value: "ACTIVE", label: "正常参与" }, { value: "INACTIVE", label: "已退出" }];
const LEVEL_OPTIONS = [{ value: "", label: "全部身份" }, { value: "MEMBER", label: "普通会员" }, { value: "DISTRICT", label: "区代" }, { value: "CITY", label: "市代" }, { value: "PROVINCE", label: "省代" }];
const DEPTH_OPTIONS = [{ value: "", label: "全部" }, { value: "DIRECT", label: "直属" }, { value: "SECOND", label: "二级" }, { value: "DEEP", label: "三级+" }];

Page({
  data: { scope: "team", title: "团队成员", keyword: "", statusIndex: 0, levelIndex: 0, depthIndex: 0, statusOptions: STATUS_OPTIONS, levelOptions: LEVEL_OPTIONS, depthOptions: DEPTH_OPTIONS, list: [], page: 1, hasMore: false, loading: true, loadingMore: false, error: "", total: 0, periodText: "本季度经营数据" },
  onLoad(options) { const scope = options && options.scope === "direct" ? "direct" : "team"; this.setData({ scope, title: scope === "direct" ? "我的直属" : "团队成员" }); wx.setNavigationBarTitle({ title: this.data.title }); this.loadMembers(true); },
  onReachBottom() { this.loadMembers(false); },
  onKeywordInput(event) { this.setData({ keyword: event.detail.value }); },
  onStatusChange(event) { this.setData({ statusIndex: Number(event.detail.value) || 0 }); this.loadMembers(true); },
  onLevelChange(event) { this.setData({ levelIndex: Number(event.detail.value) || 0 }); this.loadMembers(true); },
  onDepthChange(event) { this.setData({ depthIndex: Number(event.currentTarget.dataset.index) || 0 }); this.loadMembers(true); },
  submitSearch() { this.loadMembers(true); },
  loadMembers(reset) {
    if (this.data.loadingMore || (!reset && !this.data.hasMore)) return Promise.resolve();
    const nextPage = reset ? 1 : this.data.page + 1; const service = this.data.scope === "direct" ? businessService.listMyDirectMembers : businessService.listMyTeamMembers;
    this.setData(reset ? { loading: true, error: "" } : { loadingMore: true });
    return service({ page: nextPage, pageSize: 15, keyword: this.data.keyword, participantStatus: STATUS_OPTIONS[this.data.statusIndex].value, identityLevel: LEVEL_OPTIONS[this.data.levelIndex].value, depthScope: DEPTH_OPTIONS[this.data.depthIndex].value }).then((result) => {
      const rows = (result.list || []).map((item) => Object.assign({}, item, { avatarText: String(item.nickname || "用户").slice(0, 1), identityText: levelText(item.identityLevel), relationText: relationText(item.depth), personalPerformanceText: fenToReadableCurrency(item.quarterPersonalPerformanceFen), teamPerformanceText: fenToCompactCurrency(item.quarterBusinessPerformanceFen), boundAtText: formatDate(item.boundAt) }));
      this.setData({ list: reset ? rows : this.data.list.concat(rows), page: result.page, hasMore: result.hasMore, total: result.total, loading: false, loadingMore: false });
    }).catch((error) => this.setData({ loading: false, loadingMore: false, error: error.message || "成员数据加载失败" }));
  },
  retry() { this.loadMembers(true); },
  openMember(event) { const targetUserId = event.currentTarget.dataset.id; if (targetUserId) wx.navigateTo({ url: `/pages/team-member-detail/index?targetUserId=${encodeURIComponent(targetUserId)}` }); },
  copyPhone(event) { const phone = event.currentTarget.dataset.phone; if (phone) wx.setClipboardData({ data: phone }); }
});
