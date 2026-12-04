const referral = require("../../services/referral");
const { fenToReadableCurrency } = require("../../utils/money");
const { formatDateTime } = require("../../utils/date");
const { withTimeout } = require("../../utils/timeout");

Page({
  data: { list: [], page: 0, hasMore: true, loading: true, loadingMore: false, error: "" },
  onLoad() { this.loadOrders(true); },
  onShow() { if (this.hasShown) this.loadOrders(true); this.hasShown = true; },
  onReachBottom() { if (!this.data.error) this.loadOrders(false); },
  loadOrders(reset) {
    if (!reset && (this.pending || !this.data.hasMore)) return Promise.resolve();
    const revision = this.revision = (this.revision || 0) + 1;
    const page = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, loadingMore: false, error: "" } : { loadingMore: true, error: "" });
    const request = withTimeout(referral.listMyV3ReceivedTeamOrders({ page, pageSize: 15 }), 12000).then((data) => {
      if (revision !== this.revision) return;
      const rows = data.list.map((item) => ({ ...item, amountText: fenToReadableCurrency(item.amountFen), receivedText: formatDateTime(item.receivedAt) }));
      this.setData({ list: reset ? rows : this.data.list.concat(rows), page: data.page, hasMore: data.hasMore, loading: false, loadingMore: false });
    }).catch((error) => { if (revision === this.revision) { this.failedReset = reset; this.setData({ loading: false, loadingMore: false, error: error.message || "团队订单加载失败" }); } })
      .finally(() => { if (this.pending === request) this.pending = null; });
    this.pending = request;
    return request;
  },
  retry() { return this.loadOrders(this.failedReset === true || this.data.list.length === 0); }
});
