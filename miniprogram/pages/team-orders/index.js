const businessService = require("../../services/business-data-source");
const { fenToReadableCurrency } = require("../../utils/money");
const { getOrderStatusMeta } = require("../../config/order");

function dateText(value) {
  const date = new Date(value); if (Number.isNaN(date.getTime())) return "日期未知";
  const china = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${china.getUTCMonth() + 1}月${china.getUTCDate()}日`;
}
function money(value) { return fenToReadableCurrency(Number(value) || 0); }

Page({
  data: { loading: true, loadingMore: false, error: "", list: [], groups: [], page: 1, hasMore: false, truncated: false, expandedIds: {}, summaries: { today: {}, month: {}, quarter: {} } },
  onLoad() { this.loadOrders(true); },
  onReachBottom() { this.loadOrders(false); },
  loadOrders(reset) {
    if (this.data.loadingMore || (!reset && !this.data.hasMore)) return Promise.resolve();
    const nextPage = reset ? 1 : this.data.page + 1;
    this.setData(reset ? { loading: true, error: "" } : { loadingMore: true });
    return businessService.listMyTeamOrders({ page: nextPage, pageSize: 15 }).then((result) => {
      const confirmedStatuses = { PAID: true, SHIPPED: true, RECEIVED: true };
      const rows = (result.list || []).map((item) => { const meta = getOrderStatusMeta(item.status); return Object.assign({}, item, { amountText: money(item.payAmountFen), performanceText: item.isPerformanceRecorded ? `计入业绩 ${money(item.performanceFen)}` : "暂未计入业绩", confirmedAmountFen: confirmedStatuses[item.status] ? Number(item.payAmountFen || 0) : 0, statusText: meta.label, statusType: meta.type, dateText: dateText(item.createdAt) }); });
      const list = reset ? rows : this.data.list.concat(rows); const groupMap = {};
      list.forEach((item) => { if (!groupMap[item.dateText]) groupMap[item.dateText] = { dateText: item.dateText, list: [], orderAmountFen: 0, performanceFen: 0 }; groupMap[item.dateText].list.push(item); groupMap[item.dateText].orderAmountFen += item.confirmedAmountFen; groupMap[item.dateText].performanceFen += Number(item.performanceFen || 0); });
      const groups = Object.keys(groupMap).map((key) => Object.assign(groupMap[key], { orderAmountText: money(groupMap[key].orderAmountFen), performanceText: money(groupMap[key].performanceFen) }));
      const summaries = {}; Object.keys(result.summaries || {}).forEach((key) => { const item = result.summaries[key] || {}; summaries[key] = Object.assign({}, item, { orderAmountText: money(item.orderAmountFen), performanceText: money(item.performanceFen) }); });
      this.setData({ list, groups, summaries, page: result.page, hasMore: result.hasMore, truncated: result.truncated, loading: false, loadingMore: false });
    }).catch((error) => this.setData({ loading: false, loadingMore: false, error: error.message || "团队订单加载失败" }));
  },
  retry() { this.loadOrders(true); },
  toggleGroup(event) { const key = event.currentTarget.dataset.key; this.setData({ [`expandedIds.${key}`]: !this.data.expandedIds[key] }); }
});
