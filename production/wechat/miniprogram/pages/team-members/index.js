const referral = require("../../services/referral");
const display = require("../../utils/team-display");
const { withTimeout } = require("../../utils/timeout");
Page({
  data: { loading: true, loadingMore: false, error: "", moreError: "", list: [], overview: null, hasMore: false, page: 1,
    scope: "all", levelIndex: 0, levels: ["全部等级", "普通会员", "区代", "市代", "省代"], search: "",
    scopes: [{ id: "all", name: "全部" }, { id: "direct", name: "直属" }, { id: "indirect", name: "间接" }, { id: "pending", name: "待生效" }] },
  onLoad() { wx.setNavigationBarTitle({ title: "我的团队" }); return this.loadMembers(true, true); },
  onShow() { if (this.shown) this.loadMembers(true, true); this.shown = true; },
  onReachBottom() { return this.loadMembers(false); },
  onSearchInput(e) { this.setData({ search: e.detail.value }); },
  searchMembers() { this.query = this.data.search.trim(); return this.loadMembers(true); },
  setScope(e) { this.setData({ scope: e.currentTarget.dataset.id }); return this.loadMembers(true); },
  setLevel(e) { this.setData({ levelIndex: Number(e.detail.value) }); return this.loadMembers(true); },
  openInvite() { wx.navigateTo({ url: "/pages/referral/index" }); },
  copyInviteCode() { if (this.data.overview?.inviteCode) wx.setClipboardData({ data: this.data.overview.inviteCode }); },
  onShareAppMessage() {
    const code = this.data.overview?.inviteCode;
    return { title: "邀请你一起发现臻选美妆", path: code ? "/pages/referral/index?inviteCode=" + encodeURIComponent(code) : "/pages/home/index" };
  },
  openDetail(e) {
    const { key, type, view } = e.currentTarget.dataset;
    const at = e.currentTarget.dataset.at;
    const suffix=e.currentTarget.dataset.number?.slice(-4);
    const query = key ? "memberKey=" + encodeURIComponent(key) + (at ? "&boundTime=" + encodeURIComponent(at) : "") +
      (suffix ? "&memberSuffix="+encodeURIComponent(suffix) : "") : type ? "type=" + type : "view=" + view;
    wx.navigateTo({ url: "/pages/v3-team-member-detail/index?" + query });
  },
  async loadMembers(reset, refresh = false) {
    if (!reset && (this.data.loading || this.data.loadingMore || !this.data.hasMore)) return;
    const revision = reset ? (this.revision = (this.revision || 0) + 1) : this.revision;
    const page = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, loadingMore: false, moreError: "", error: "" } : { loadingMore: true, moreError: "" });
    try {
      const result = await withTimeout(referral.getMyTeamDashboard({ page, refresh, after: reset ? "" : this.data.list[this.data.list.length - 1]?.key, search: this.query || "",
        scope: this.data.scope, level: ["", "MEMBER", "DISTRICT", "CITY", "PROVINCE"][this.data.levelIndex] }), 12000);
      if (revision !== this.revision) return;
      if (result.changed) return this.loadMembers(true);
      const list = result.list.map(row => display.member(row, result.overview.formal === false));
      this.setData({ overview: display.dashboard(result.overview), list: reset ? list : this.data.list.concat(list),
        total: result.total, page, hasMore: result.hasMore, loading: false, loadingMore: false });
    } catch (error) {
      if (revision !== this.revision) return;
      this.setData({ loading: false, loadingMore: false, [reset ? "error" : "moreError"]: error.message || "团队数据加载失败" });
    }
  },
  retry() { return this.loadMembers(true, true); }, retryMore() { return this.loadMembers(false); }
});
