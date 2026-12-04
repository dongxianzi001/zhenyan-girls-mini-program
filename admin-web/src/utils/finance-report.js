import { formatDate } from "./date.js";

const accrualParts = ["directAccrual","teamAccrual","peerAccrual","poolAccrual"];
const fields = {
  receipts: "orderNo/订单号 payAmountFen/应付 declaredFen/申报 actualFen/凭据金额 bankReference/银行流水号 bankReceivedDate/银行到账日 confirmedAt/内部核款时间 operator/核款人 bankVoucherRef/原始银行凭据 evidenceId/核款记录 resultText/核验结果",
  accrual: "kind/类别 id/计提来源 sourceId/业务来源 memberId/受益会员 period/归属期 at/确认计提时间 amountFen/计提金额",
  settled: "_id/结算凭据 runId/批次或来源 sourceId/经济来源 beneficiaryMemberId/受益会员 type/类别 amountFen/结算总额 poolAFen/A池组成 poolBFen/B池组成 settledAt/正式结算时间 entryId/钱包流水 postedAt/钱包入账时间",
  ledger: "_id/流水编号 memberId/会员 type/流水类型 rewardType/奖励类别 creditId/结算凭据 requestId/提现申请 createdAt/内部入账时间 amountFen/发生额 beforeAvailableFen/变动前可用 afterAvailableFen/变动后可用 beforeFrozenFen/变动前冻结 afterFrozenFen/变动后冻结",
  withdraw: "_id/提现申请 memberId/会员 status/状态 createdAt/申请时间 amountFen/申请金额 freezeEntryId/冻结流水 finalEntryId/终态流水 externalPaidAt/银行实际付款时间 paidAt/内部登记时间 externalPaidAmountFen/银行实付 externalPaymentReference/银行流水号 evidenceRef/打款凭证",
  balance: "openingAvailableFen/期初可用 openingFrozenFen/期初冻结 creditFen/奖励入钱包 freezeFen/冻结 releaseFen/解冻 paidLedgerFen/内部完成付款 closingAvailableFen/期末可用 closingFrozenFen/期末冻结",
  daily: "day/北京时间银行日期 receivedFen/银行经营收款 paidFen/银行实际付款",
  summary: "label/指标 count/明细行数 amountFen/金额"
};
const sum = (rows, field) => rows.reduce((n, r) => {
  if (!Number.isSafeInteger(r[field]) || !Number.isSafeInteger(n + r[field])) throw new Error("原始记录金额无效");
  return n + r[field];
}, 0);
export async function readReport(month, read, opening, full, active) {
  const sections = ["cashIn",...accrualParts,"ledger","bankPaid", ...(full ? ["reviews","settled","applications","openingLedger"] : [])];
  const sets = {};
  for (const section of sections) {
    let cursor = "";
    const seen = new Set();
    sets[section] = [];
    do {
      if (!active()) return null;
      const page = await read({ action: "financeDetail", section, month, cursor });
      if (!Array.isArray(page.rows) || page.cursor && seen.has(page.cursor)) throw new Error("财务分页进度异常");
      sets[section].push(...page.rows);
      cursor = page.cursor;
      seen.add(cursor);
    } while (cursor);
  }
  const accrual = accrualParts.flatMap(k => sets[k]);
  const entries = type => sets.ledger.filter(row => row.type === type);
  const creditFen = sum(entries("REWARD_CREDIT"),"amountFen"), freezeFen = sum(entries("WITHDRAW_FREEZE"),"amountFen");
  const releaseFen = sum(entries("WITHDRAW_RELEASE"),"amountFen"), paidLedgerFen = sum(entries("WITHDRAW_COMPLETE"),"amountFen");
  const summary = [
    { label: "实际经营收款", amountFen: sum(sets.cashIn,"actualFen") }, { label: "奖励计提", amountFen: sum(accrual,"amountFen") },
    { label: "奖励入钱包", amountFen: creditFen }, { label: "银行实际付款", amountFen: sum(sets.bankPaid,"externalPaidAmountFen") }
  ];
  if (!full) return { summary };
  [sets.cashIn, accrual, entries("REWARD_CREDIT"), sets.bankPaid].forEach((rows,i) => { summary[i].count = rows.length; });
  const metric = (label,rows,field) => ({label,count:rows.length,amountFen:sum(rows,field)});
  const reviewed = sets.reviews.filter(r => r.verified && formatDate(r.confirmedAt).slice(0,7) === month);
  const monthly = [...summary,
    metric("本月内部核验通过",reviewed,"actualFen"),metric("本月提现申请",sets.applications,"amountFen"),
    metric("本月冻结",entries("WITHDRAW_FREEZE"),"amountFen"),metric("本月解冻",entries("WITHDRAW_RELEASE"),"amountFen"),
    metric("本月内部登记付款",entries("WITHDRAW_COMPLETE"),"amountFen")];
  for (const kind of ["DIRECT","TEAM","PEER","全国A池","全国B池"])
    monthly.push(metric("计提组成 · "+kind,accrual.filter(row=>row.kind===kind),"amountFen"));
  for (const kind of ["DIRECT","TEAM","PEER","NATIONAL"])
    monthly.push(metric("入钱包组成 · "+kind, entries("REWARD_CREDIT").filter(row=>row.rewardType===kind),"amountFen"));
  const deltas = rows => rows.reduce((totals,row) => {
    const amount = row.amountFen;
    const available = row.afterAvailableFen - row.beforeAvailableFen;
    const frozen = (row.afterFrozenFen ?? 0) - (row.beforeFrozenFen ?? 0);
    const expected = { REWARD_CREDIT:[amount,0], WITHDRAW_FREEZE:[-amount,amount], WITHDRAW_RELEASE:[amount,-amount], WITHDRAW_COMPLETE:[0,-amount] }[row.type];
    if (!Number.isSafeInteger(amount) || amount <= 0 || !expected || !Number.isSafeInteger(row.beforeAvailableFen) ||
        !Number.isSafeInteger(row.afterAvailableFen) || available !== expected[0] || frozen !== expected[1] ||
        ![row.beforeAvailableFen,row.afterAvailableFen,row.beforeFrozenFen ?? 0,row.afterFrozenFen ?? 0].every(n => Number.isSafeInteger(n) && n >= 0))
      throw new Error("钱包流水金额与余额变化不符");
    return [totals[0]+available,totals[1]+frozen];
  },[0,0]);
  const [openingAvailable,openingFrozen] = deltas(sets.openingLedger);
  if (openingAvailable !== opening.availableFen || openingFrozen !== opening.frozenFen) throw new Error("期初余额与期初流水不符，请刷新核对");
  const balance = { openingAvailableFen: opening.availableFen, openingFrozenFen: opening.frozenFen, creditFen, freezeFen, releaseFen, paidLedgerFen,
    closingAvailableFen: opening.availableFen + creditFen - freezeFen + releaseFen, closingFrozenFen: opening.frozenFen + freezeFen - releaseFen - paidLedgerFen };
  const [availableChange,frozenChange] = deltas(sets.ledger);
  if (openingAvailable + availableChange !== balance.closingAvailableFen || openingFrozen + frozenChange !== balance.closingFrozenFen ||
      balance.closingAvailableFen < 0 || balance.closingFrozenFen < 0) throw new Error("月末余额与流水变动不符");
  const days = new Map();
  function dayRow(day) {
    if (!days.has(day)) days.set(day,{ day, receivedFen: 0, paidFen: 0 });
    return days.get(day);
  }
  sets.cashIn.forEach(r => { dayRow(r.bankReceivedDate).receivedFen += r.actualFen; });
  sets.bankPaid.forEach(r => { dayRow(formatDate(r.externalPaidAt).slice(0,10)).paidFen += r.externalPaidAmountFen; });
  const sheets = [
    ["收款明细","receipts",sets.cashIn], ["订单核款明细","receipts",sets.reviews], ["奖励计提明细","accrual",accrual],
    ["正式结算明细","settled",sets.settled], ["钱包流水明细","ledger",sets.ledger], ["提现申请明细","withdraw",sets.applications],
    ["冻结与解冻明细","ledger",sets.ledger.filter(r => ["WITHDRAW_FREEZE","WITHDRAW_RELEASE"].includes(r.type))],
    ["银行实际付款明细","withdraw",sets.bankPaid], ["月末余额汇总","balance",[balance]],
    ["期初余额来源","ledger",sets.openingLedger], ["每日银行收付","daily",[...days.values()].sort((a,b)=>a.day.localeCompare(b.day))], ["月度发生额","summary",monthly]
  ];
  return { summary, sheets, month };
}
export function workbook(report) {
  return report.sheets.map(([sheet,category,rows]) => {
    const cols = fields[category].split(" ").map(s=>s.split("/"));
    const header = cols.map(([key,title])=>({value:title + (key.endsWith("Fen") ? "（元）" : ""),fontWeight:"bold"}));
    const data = rows.map(row=>cols.map(([key])=>{
      const value = row[key];
      if (value == null || value === "") return null;
      if (key.endsWith("Fen")) return {type:Number,value:value/100,format:"#,##0.00"};
      return {type:String,value:key.endsWith("At") || key === "at" ? formatDate(value) : String(value)};
    }));
    return { sheet, data:[header,...data], columns:cols.map(()=>({width:24})) };
  });
}
