const referral = require("../../services/referral");
const { levelText, relationText } = require("../../config/business");
const { formatDateTime } = require("../../utils/date");
const { withTimeout } = require("../../utils/timeout");
const display = require("../../utils/team-display");
const { getCloudEnvironment } = require("../../utils/cloud");
Page({
  data: { loading: true, error: "", moreError: "", member: null, rows: [], range: "all", hasMore: false,
    ranges: [{ value: "week", label: "本周" }, { value: "month", label: "本月" }, { value: "all", label: "累计" }] },
  onLoad(options) {
    this.targetUserId = options.targetUserId;
    this.scope = options.scope === "direct" ? "direct" : undefined;
    this.key = options.memberKey;
    this.boundTime = options.boundTime;
    this.memberSuffix = options.memberSuffix;
    this.type = options.type;
    const view = options.view === "history" ? "history" : this.key ? "member" : "sources";
    this.setData({ view });
    wx.setNavigationBarTitle({ title: this.targetUserId || this.key ? "成员详情" : display.names[this.type] || "已封账周业绩" });
    return this.loadDetail();
  },
  copyReference(e) { const value = e.currentTarget.dataset.value; if (value) wx.setClipboardData({ data: value }); },
  changeRange(e) { this.setData({ range: e.currentTarget.dataset.value }); return this.loadDetail(); },
  onReachBottom() { return this.more(); },
  more() { if (this.data.hasMore && !this.data.loading && !this.fetching) return this.loadDetail(true); },
  async loadDetail(more = false) {
    const revision = this.revision = (this.revision || 0) + 1;
    this.fetching = true;
    this.setData({ loading: !more, error: "", moreError: "" });
    try {
      if (this.targetUserId) {
        const { member } = await withTimeout(referral.getMyV3TeamMember(this.targetUserId, this.scope), 12000);
        if (revision === this.revision) this.setData({ legacy: true, loading: false, member: { ...member, identityText: levelText(member.identityLevel),
          relation: relationText(member.depth), date: formatDateTime(member.boundAt) } });
        return;
      }
      const page = more ? this.page + 1 : 1;
      const result = await withTimeout(referral.getMyTeamDashboard({ view: this.data.view, type: this.type, memberKey: this.key, boundTime: this.boundTime, memberSuffix:this.memberSuffix,
        page, after: more ? this.data.rows[this.data.rows.length - 1]?.key : "", range: this.data.range }), 12000);
      if (revision !== this.revision) return;
      if (result.changed) return this.loadDetail();
      const env = getCloudEnvironment();
      const ledgerOffline = env?.valid === true && env.environmentName === "test";
      const rows = this.data.view === "history" ? result.list.map(r => ({ key: r.week, week: r.week, amount: display.money(r.fen) })) : result.list.map(display.source);
      this.page = page;
      this.setData({ loading: false, ledgerOffline, testLedgerNote: display.testLedgerNote, unavailable: Boolean(result.unavailable), hasMore: result.hasMore, rows: more ? this.data.rows.concat(rows) : rows,
        member: result.member ? display.member(result.member, ledgerOffline) : null, week: result.week || "", month: result.month || "",
        weekAmount: !ledgerOffline && Number.isSafeInteger(result.weekFen) ? display.money(result.weekFen) : "",
        monthAmount: !ledgerOffline && Number.isSafeInteger(result.monthFen) ? display.money(result.monthFen) : "" });
    } catch (error) { if (revision === this.revision) this.setData({ loading: false, [more ? "moreError" : "error"]: error.message || "来源加载失败" }); }
    finally { if (revision === this.revision) this.fetching = false; }
  },
  retry() { return this.loadDetail(); }
});
