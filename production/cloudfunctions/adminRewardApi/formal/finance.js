const { financeDetail, opening, orderFields } = require("./finance-report");
const { reconcileOrders } = require("./finance-reconciliation");
const FUND = { fundDomain: "FORMAL", isTestData: false };
const LEDGER = { ...FUND, domain: "V3" };
const ORDERS = { ...FUND, economicDomain: "V3" };
const PAGE_SIZE = 25;

function invalid(message) {
  throw Object.assign(new Error(message), { code: "FINANCE_QUERY_INVALID", isBusinessError: true });
}

function monthRange(month, command) {
  if (typeof month !== "string" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) invalid("请选择有效月份");
  const [year, number] = month.split("-").map(Number);
  const start = new Date(Date.UTC(year, number - 1, 1, -8));
  const end = new Date(Date.UTC(year, number, 1, -8));
  return command.gte(start).and(command.lt(end));
}

function checkedAmount(value) {
  if (!Number.isSafeInteger(value) || value < 0) invalid("账本金额异常，请核对原始流水");
  return value;
}

async function readFinance(db, input) {
  const aggregate = db.command.aggregate;
  const entries = db.collection("v3FormalWalletEntries");
  if (input.action === "financeDetail") return financeDetail(db, input);
  if (input.action === "financeMonthlyReport") return { month: input.month, opening: await opening(db, input.month) };
  if (input.action === "financeOverview") {
    const [balances, payments, withdrawals] = await Promise.all([
      db.collection("v3FormalWallets").aggregate().match(LEDGER).group({ _id: null,
        available: aggregate.sum("$availableBalanceFen"), frozen: aggregate.sum("$frozenBalanceFen"),
        wallets: aggregate.sum(1) }).end(),
      db.collection("orders").aggregate().match(db.command.and([{ ...ORDERS, status: "PAYMENT_REVIEW" },
        db.command.or([{ economicExclusion:db.command.exists(false) },{ economicExclusion:null },{ economicExclusion:"" }])]))
        .group({ _id: null, count: aggregate.sum(1), amount: aggregate.sum("$payAmountFen") }).end(),
      db.collection("v3FormalWithdrawRequests").aggregate().match({ ...LEDGER, status: db.command.in(["PENDING","UNDER_REVIEW"]) })
        .group({ _id: null, count: aggregate.sum(1), amount: aggregate.sum("$amountFen") }).end()
    ]);
    const row = balances.list[0] || { available: 0, frozen: 0, wallets: 0 };
    return { availableFen: checkedAmount(row.available), frozenFen: checkedAmount(row.frozen),
      wallets: row.wallets, paymentReviews: payments.list[0]?.count || 0, paymentReviewFen: checkedAmount(payments.list[0]?.amount ?? 0),
      withdrawalReviews: withdrawals.list[0]?.count || 0, withdrawalReviewFen: checkedAmount(withdrawals.list[0]?.amount ?? 0) };
  }
  const page = input.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(page * PAGE_SIZE)) invalid("页码无效");
  let source, fields;
  if (input.action === "financeReceipts") {
    const filter = { ...ORDERS };
    if (input.status) {
      if (!["PAYMENT_REVIEW", "PENDING_PAYMENT"].includes(input.status)) invalid("核款状态无效");
      filter.status = input.status;
    }
    if (input.orderNo) {
      if (typeof input.orderNo !== "string" || input.orderNo.length > 80) invalid("订单号无效");
      filter.orderNo = input.orderNo;
    }
    source = db.collection("orders").where(filter);
    fields = orderFields;
  } else if (input.action === "financeWalletEntries") {
    source = entries.where({ ...LEDGER, createdAt: monthRange(input.month, db.command) });
    fields = { type: true, rewardType: true, memberId: true, amountFen: true, creditId: true, requestId: true,
      createdAt: true, beforeAvailableFen: true, afterAvailableFen: true, beforeFrozenFen: true, afterFrozenFen: true };
  } else invalid("不支持的财务查询");
  const [count, records] = await Promise.all([source.count(), source.field({ ...fields, _id: true })
    .orderBy("createdAt", "desc").orderBy("_id", "desc").skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).get()]);
  return { rows: input.action === "financeReceipts" ? await reconcileOrders(db, records.data) : records.data, page, pageSize: PAGE_SIZE, total: count.total };
}

module.exports = { readFinance };
