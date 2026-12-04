const { reconcileOrders, matchRows, fund, orders } = require("./finance-reconciliation");

const { formalItemHash } = require("./_shared/v3-formal-settlement-link");
const size = 40;
function period(month) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month || "")) throw new Error("请选择有效月份");
  const [y, m] = month.split("-").map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1, -8)), end: new Date(Date.UTC(y, m, 1, -8)),
    first: month + "-01", next: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10) };
}
async function pageRows(db, name, filter, cursor, fields) {
  if (typeof cursor !== "string" || cursor.length > 600) throw new Error("明细游标无效");
  const query = db.collection(name).where(cursor ? { ...filter, _id: db.command.gt(cursor) } : filter);
  const data = (await query.field(fields).orderBy("_id", "asc").limit(size).get()).data;
  return { data, cursor: data.length === size ? data[data.length - 1]._id : "" };
}
const orderFields = { _id: true, economicDomain: true, fundDomain: true, isTestData: true, orderNo: true, status: true,
  payAmountFen: true, paymentReview: true, "paymentDeclaration.amountFen": true, "paymentDeclaration.thirdPartyTransactionNo": true,
  "paymentDeclaration.thirdPartyTransactionNoNormalized": true, thirdPartyTransactionNoNormalized: true, createdAt: true, economicExclusion: true };

async function financeDetail(db, { section, month, cursor = "" }) {
  const { start, end, first, next } = period(month);
  const range = db.command.gte(start).and(db.command.lt(end));
  const base = { ...fund };
  let data, more;
  const read = async (name, filter, fields) => {
    const page = await pageRows(db, name, filter, cursor, fields);
    more = page.cursor;
    return page.data;
  };
  if (section === "cashIn") {
    const proofs = await read("v3FormalPaymentEvidence", { ...fund, bankReceivedDate: db.command.gte(first).and(db.command.lt(next)) },
      { orderId: true, _id: true });
    const matches = await matchRows(db, "orders", orders, "_id", proofs.map(x => x.orderId));
    const rows = proofs.flatMap(x => matches.get(x.orderId) || []);
    data = (await reconcileOrders(db, rows)).filter(x => x.verified);
  } else if (section === "reviews") {
    // Include orders created, declared or confirmed this month even when the bank date is different.
    const window = db.command.or([{ createdAt: range }, { "paymentDeclaration.declaredAt": range }, { "paymentReview.confirmedAt": range }]);
    const condition = db.command.and([orders, window, ...(cursor ? [{ _id: db.command.gt(cursor) }] : [])]);
    const page = (await db.collection("orders").where(condition).field(orderFields).orderBy("_id", "asc").limit(size).get()).data;
    data = await reconcileOrders(db, page);
    more = page.length === size ? page[page.length - 1]._id : "";
  } else if (section === "directAccrual") {
    // An historical item has no creation timestamp. Use its verified batch's completion time.
    let runCursor = "", itemIndex = 0;
    if (cursor) {
      const decoded = JSON.parse(cursor);
      if (!Array.isArray(decoded) || !/^V3_FORMAL_DIRECT_WEEK:\d{4}-\d{2}-\d{2}$/.test(decoded[0])
        || !Number.isSafeInteger(decoded[1]) || decoded[1] < 0) throw new Error("直属计提游标无效");
      [runCursor,itemIndex] = decoded;
    }
    const batchFilter = { ...fund, snapshotVerified:true, status:"SETTLEMENT_COMPLETE", completedAt:range };
    if (runCursor) batchFilter._id = itemIndex ? runCursor : db.command.gt(runCursor);
    const run = (await db.collection("v3FormalSettlementRuns").where(batchFilter).orderBy("_id","asc").limit(1).get()).data[0];
    if (!run && itemIndex) throw new Error("直属计提批次已变化");
    data = [];
    more = "";
    if (run) {
      if (!Number.isSafeInteger(run.itemCount) || run.itemCount < itemIndex) throw new Error("直属计提批次数量异常");
      const items = (await db.collection("v3FormalSettlementItems").where({ ...fund, runId:run._id, type:"DIRECT", index:db.command.gte(itemIndex) })
        .orderBy("index","asc").limit(size).get()).data;
      if (items.length !== Math.min(size,run.itemCount-itemIndex)) throw new Error("直属计提明细缺失");
      data = items.map((item,i) => {
        if (item.index !== itemIndex+i || item.itemHash !== run.itemHashes?.[item.index] || formalItemHash(item, run.snapshotDigest) !== item.itemHash) throw new Error("直属计提明细与快照不符");
        return { id:item._id, kind:"DIRECT", sourceId:item.sourceId, memberId:item.beneficiaryMemberId, period:run.settlementDate,
          at:run.completedAt, amountFen:item.amountFen };
      });
      itemIndex += items.length;
      more = JSON.stringify([run._id, itemIndex < run.itemCount ? itemIndex : 0]);
    }
  } else if (section === "poolAccrual") {
    const runs = await read("v3FormalSettlementRuns", { ...base, kind:"NATIONAL", approvedAt:range },
      { _id:true, pools:true, approvedAt:true, month:true });
    data = runs.flatMap(r => ["A","B"].map(pool => ({ id:r._id, kind:"全国" + pool + "池", period:r.month, at:r.approvedAt,
      amountFen:r.pools["pool" + pool + "Fen"] - r.pools["unallocated" + pool + "Fen"] })));
  } else if (section === "teamAccrual" || section === "peerAccrual") {
    const team = section === "teamAccrual";
    const sources = await read(team ? "v3FormalTeamSources" : "v3FormalPeerAccruals", { ...base, createdAt: range },
      { _id: true, orderId: true, eventId: true, sourceTeamId: true, recipients: true, beneficiaryMemberId: true, month: true,
        week: true, amountFen: true, createdAt: true });
    data = sources.flatMap(s => team ? s.recipients.map(r => ({ id: s._id, kind: "TEAM", memberId: r.memberId, sourceId: s.orderId,
      at: s.createdAt, period: s.week, amountFen: r.amountFen })) : [{ id: s._id, kind: "PEER", memberId: s.beneficiaryMemberId,
      sourceId: s.sourceTeamId, at: s.createdAt, period: s.month, amountFen: s.amountFen }]);
  } else if (section === "settled") {
    data = await read("v3FormalSettlementCredits", { ...base, status: "SETTLED", settledAt: range },
      { _id: true, type: true, runId: true, sourceId: true, beneficiaryMemberId: true, amountFen: true, poolAFen: true, poolBFen: true, settledAt: true });
    const byCredit = await matchRows(db, "v3FormalWalletEntries", { ...fund, type: "REWARD_CREDIT" }, "creditId", data.map(x => x._id));
    data = data.map(c => {
      const entries = byCredit.get(c._id) || [];
      if (entries.length !== 1 || entries[0].amountFen !== c.amountFen || entries[0].memberId !== c.beneficiaryMemberId ||
        c.type === "NATIONAL" && c.poolAFen + c.poolBFen !== c.amountFen) throw new Error("结算记录与钱包流水不符，请核对原账本");
      return { ...c, entryId: entries[0]._id, postedAt: entries[0].createdAt };
    });
  } else if (section === "ledger" || section === "openingLedger") {
    data = await read("v3FormalWalletEntries", { ...base, createdAt: section === "openingLedger" ? db.command.lt(start) : range },
      { _id: true, memberId: true, type: true, rewardType: true, creditId: true, requestId: true, amountFen: true,
        beforeAvailableFen: true, afterAvailableFen: true, beforeFrozenFen: true, afterFrozenFen: true, createdAt: true });
  } else if (section === "applications" || section === "bankPaid") {
    const filter = section === "bankPaid" ? { status: "PAID", externalPaidAt: range } : { createdAt: range };
    data = await read("v3FormalWithdrawRequests", { ...base, ...filter },
      { _id: true, status: true, memberId: true, createdAt: true, amountFen: true, freezeEntryId: true, finalEntryId: true, paidAt: true,
        externalPaidAt: true, externalPaidAmountFen: true, externalPaymentReference: true, evidenceRef: true });
    if (section === "bankPaid") {
      const matches = await matchRows(db, "v3FormalWalletEntries", { ...fund, type: "WITHDRAW_COMPLETE" }, "requestId", data.map(x => x._id));
      for (const row of data) {
        const entries = matches.get(row._id) || [];
        if (entries.length !== 1 || entries[0]._id !== row.finalEntryId || entries[0].amountFen !== row.externalPaidAmountFen ||
          entries[0].memberId !== row.memberId || row.amountFen !== row.externalPaidAmountFen || !row.externalPaymentReference || !row.evidenceRef) throw new Error("银行实付与完成流水不符");
      }
    }
  } else throw new Error("财务明细类型无效");
  return { rows: data, cursor: more };
}

async function opening(db, month) {
  const a = db.command.aggregate;
  const result = await db.collection("v3FormalWalletEntries").aggregate().match({ ...fund, createdAt: db.command.lt(period(month).start) })
    .group({ _id: null, availableFen: a.sum(a.subtract(["$afterAvailableFen","$beforeAvailableFen"])),
      frozenFen: a.sum(a.subtract([a.ifNull(["$afterFrozenFen",0]),a.ifNull(["$beforeFrozenFen",0])])) }).end();
  return result.list[0] || { availableFen: 0, frozenFen: 0 };
}
module.exports = { period, financeDetail, opening, orderFields };
