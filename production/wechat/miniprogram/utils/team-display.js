const { levelText } = require("../config/business");
const { formatDateTime } = require("./date");
const names = { DIRECT: "直属推荐奖", TEAM: "团队奖励", PEER: "平级奖励", NATIONAL: "全国双池" };
const testLedgerNote = "当前为测试环境，正式资金账本未接入，奖励金额暂不展示。";
function money(fen) {
  if (fen === undefined) return "暂无数据";
  if (!Number.isSafeInteger(fen) || fen < 0) return "待核对";
  return "¥" + String(Math.floor(fen / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + String(fen % 100).padStart(2, "0");
}
function member(row, ledgerOffline = false) {
  const amount = value => ledgerOffline ? "未接入" : money(value);
  return { ...row, identityText: levelText(row.identityLevel), relation: row.depth === 1 ? "直属" : "间接",
    date: formatDateTime(row.pending ? row.verifiedAt : row.boundAt), initials: row.nickname.slice(0, 1),
    lContribution: amount(row.contributionLFen), posted: amount(row.postedFen), pendingAmount: amount(row.pendingFen) };
}
function source(row) {
  return { ...row, name: names[row.type], accrued: money(row.accruedFen), amount: money(row.postedFen),
    period: ["DIRECT", "TEAM"].includes(row.type) ? row.week + " 结算周" : row.month,
    sourceBase: money(row.sourceBaseFen), sourceDate: formatDateTime(row.sourceAt), paidDate: formatDateTime(row.postedAt), poolA: money(row.poolAFen), poolB: money(row.poolBFen) };
}
function dashboard(d) {
  const c = d.counts, f = d.funds;
  const ledgerOffline = d.formal === false;
  const rates = { MEMBER: "", DISTRICT: "3%", CITY: "5%", PROVINCE: "8%" };
  const poolState = d.threshold === null ? "不适用" : d.monthFen === null ? "待核对" :
    d.monthFen < d.threshold ? "尚未达标" : "待月结";
  const showAllocation = r => r.allocated || (r.closed && poolState === "待月结");
  return { ...d, ledgerOffline, testLedgerNote, identity: levelText(d.level),
    countsView: [["团队总人数", c.total], ["直属成员", c.direct], ["间接成员", c.indirect], ["本月新增", c.newMembers]].map(([label, value]) => ({ label, value })),
    l: money(d.lifetimeFen), gap: money(d.gapFen), w: d.level === "MEMBER" ? "不适用" : ledgerOffline ? "未接入" : money(d.weekFen),
    m: !d.threshold ? "不适用" : ledgerOffline ? "未接入" : money(d.monthFen),
    qualification: !d.threshold ? "当前等级不适用" : ledgerOffline ? "测试环境未接入正式业绩来源" : d.monthFen === null ? "市场来源待核对" :
      (d.monthFen >= d.threshold ? "已达业绩门槛" : "未达业绩门槛") + " · " + money(d.threshold),
    cardsView: (ledgerOffline ? [] : d.cards).map(r => ({ ...r, name: names[r.type], weekly: ["DIRECT", "TEAM"].includes(r.type),
      rate: { DIRECT: "20%", TEAM: rates[d.level], PEER: d.level === "MEMBER" ? "" : d.level === "PROVINCE" ? "20%" : "50%", NATIONAL: "" }[r.type],
      accrued: d.level === "MEMBER" && ["TEAM", "PEER"].includes(r.type) && r.accruedFen === 0 ? "不适用" : money(r.accruedFen), posted: money(r.postedFen), lifetime: money(r.lifetimeFen),
      poolA: showAllocation(r) ? money(r.poolAFen) : poolState, poolB: showAllocation(r) ? money(r.poolBFen) : poolState,
      allocatedAmount: showAllocation(r) ? money(r.accruedFen) : poolState })),
    fundsView: f && !ledgerOffline ? [["待结算奖励", f.pendingFen], ["累计奖励入账", f.postedFen], ["可提现余额", f.availableFen],
      ["提现冻结", f.frozenFen], ["累计银行实付", f.bankPaidFen]].map(([label, value]) => ({ label, value: money(value) })) : [] };
}
module.exports = { names, money, member, source, dashboard, testLedgerNote };
