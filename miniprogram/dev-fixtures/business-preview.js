const ACTIVE = "ACTIVE";

function isoDaysAgo(days, hour) {
  const date = new Date();
  date.setHours(hour == null ? 10 : hour, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

const MEMBER_ROWS = [
  ["m01", "王静", "DISTRICT", ACTIVE, "root", 1999800, "138****4308"],
  ["m02", "李晓", "MEMBER", ACTIVE, "root", 999900, "186****2071"],
  ["m03", "陈琳", "CITY", ACTIVE, "root", 1999900, "139****6812"],
  ["m04", "赵婷", "DISTRICT", "INACTIVE", "root", 2999700, "158****3946"],
  ["m05", "周悦", "MEMBER", ACTIVE, "root", 45000, "137****5520"],
  ["m06", "刘欣", "PROVINCE", ACTIVE, "root", 1999900, "136****9185"],
  ["m07", "孙雯", "MEMBER", ACTIVE, "m01", 1500000, "131****2400"],
  ["m08", "郭妍", "DISTRICT", ACTIVE, "m01", 1200000, "132****2537"],
  ["m09", "何佳", "MEMBER", ACTIVE, "m01", 1150200, "133****2674"],
  ["m10", "许晴", "MEMBER", ACTIVE, "m08", 1000000, "134****2811"],
  ["m11", "彭琳", "DISTRICT", ACTIVE, "m03", 1999900, "135****2948"],
  ["m12", "林雪", "MEMBER", ACTIVE, "m03", 1500000, "136****3085"],
  ["m13", "吴桐", "MEMBER", "INACTIVE", "m03", 0, "137****3222"],
  ["m14", "方媛", "CITY", ACTIVE, "m03", 2180200, "138****3359"],
  ["m15", "郑欣", "DISTRICT", ACTIVE, "m03", 2000000, "139****3496"],
  ["m16", "罗曼", "MEMBER", ACTIVE, "m11", 1000000, "130****3633"],
  ["m17", "蒋文", "DISTRICT", ACTIVE, "m14", 2000000, "131****3770"],
  ["m18", "宋琪", "MEMBER", ACTIVE, "m04", 3000000, "132****3907"],
  ["m19", "沈月", "DISTRICT", ACTIVE, "m04", 2900300, "133****4044"],
  ["m20", "唐宁", "MEMBER", ACTIVE, "m05", 999900, "134****4181"],
  ["m21", "韩露", "CITY", ACTIVE, "m06", 8000000, "135****4318"],
  ["m22", "秦菲", "DISTRICT", "INACTIVE", "m06", 6000000, "136****4455"],
  ["m23", "夏雨", "MEMBER", ACTIVE, "m06", 5999900, "137****4592"],
  ["m24", "顾然", "PROVINCE", ACTIVE, "m21", 6177400, "138****4729"]
];

function buildMembers() {
  const rows = MEMBER_ROWS.map((row, index) => ({
    _id: row[0], nickname: row[1], avatarUrl: "", identityLevel: row[2], participantStatus: row[3],
    referrerUserId: row[4], quarterPersonalPerformanceFen: row[5], maskedPhone: row[6],
    boundAt: isoDaysAgo(120 + index * 9, 9)
  }));
  const byId = rows.reduce((map, item) => { map[item._id] = item; return map; }, {});
  const teamTotal = (member) => member.quarterPersonalPerformanceFen + rows.filter((item) => item.referrerUserId === member._id).reduce((total, child) => total + teamTotal(child), 0);
  rows.forEach((item, index) => {
    let parentId = item.referrerUserId; let depth = 1;
    while (parentId !== "root" && byId[parentId]) { depth += 1; parentId = byId[parentId].referrerUserId; }
    const businessTotal = teamTotal(item);
    item.depth = depth;
    item.quarterBusinessPerformanceFen = businessTotal;
    item.quarterTeamPerformanceFen = businessTotal - item.quarterPersonalPerformanceFen;
    item.quarterEffectiveOrderCount = [0, 1, 2, 4, 5, 6, 10].includes(index) ? 1 : 0;
    item.personalPerformanceFen = item.quarterPersonalPerformanceFen * 2;
    item.teamPerformanceFen = item.quarterTeamPerformanceFen * 2;
    item.cumulativeBusinessPerformanceFen = item.personalPerformanceFen + item.teamPerformanceFen;
    item.effectiveOrderCount = item.quarterEffectiveOrderCount + index % 5;
    item.directCount = rows.filter((child) => child.referrerUserId === item._id).length;
    item.canCopyPhone = depth === 1 && item.participantStatus === ACTIVE;
    item.contactPhone = item.canCopyPhone ? item.maskedPhone.replace("****", "1234") : "";
  });
  return rows;
}

const ORDER_ROWS = [
  ["PENDING_PAYMENT", 999900, "臻颜少女主理人方案", "王**", 0, 0],
  ["PAYMENT_REVIEW", 1999900, "臻颜少女合伙人方案", "陈**", 0, 0],
  ["RECEIVED", 999900, "臻颜少女主理人方案", "李**", 999900, 0],
  ["PAID", 45000, "童颜肌底面膜 10盒组合装", "周**", 0, 1],
  ["SHIPPED", 1999900, "臻颜少女合伙人方案", "刘**", 0, 1],
  ["RECEIVED", 4500000, "童颜肌底面膜 100组", "许**", 4500000, 1],
  ["REFUND_REVIEW", 999900, "臻颜少女主理人方案", "赵**", 0, 3],
  ["REFUND_PENDING", 1999900, "臻颜少女合伙人方案", "孙**", 0, 3],
  ["REFUNDED", 45000, "童颜肌底面膜 10盒组合装", "何**", 0, 5],
  ["RECEIVED", 1999900, "臻颜少女合伙人方案", "郭**", 1999900, 5],
  ["PAID", 999900, "臻颜少女主理人方案", "林**", 0, 8],
  ["RECEIVED", 19990000, "云柔净润洁面乳企业组合", "吴**", 19990000, 11],
  ["RECEIVED", 999900, "臻颜少女主理人方案", "方**", 999900, 14],
  ["SHIPPED", 45000, "童颜肌底面膜 10盒组合装", "郑**", 0, 18],
  ["PAYMENT_REVIEW", 999900, "臻颜少女主理人方案", "罗**", 0, 24],
  ["RECEIVED", 1999900, "臻颜少女合伙人方案", "蒋**", 1999900, 31],
  ["PENDING_PAYMENT", 45000, "童颜肌底面膜 10盒组合装", "宋**", 0, 45],
  ["RECEIVED", 28162400, "品牌日常护理产品组合", "沈**", 28162400, 58]
];

function buildOrders() {
  return ORDER_ROWS.map((row, index) => ({
    _id: `preview-order-${index + 1}`, orderNo: `PREVIEW${String(index + 1).padStart(4, "0")}`,
    status: row[0], payAmountFen: row[1], productName: row[2], buyerNickname: row[3],
    performanceFen: row[4], isPerformanceRecorded: row[0] === "RECEIVED" && row[4] > 0,
    createdAt: isoDaysAgo(row[5], 9 + index % 8), receivedAt: row[0] === "RECEIVED" ? isoDaysAgo(Math.max(0, row[5] - 1), 16) : ""
  }));
}

function startOfToday(now) { const date = new Date(now); date.setHours(0, 0, 0, 0); return date; }
function startOfMonth(now) { return new Date(now.getFullYear(), now.getMonth(), 1); }
function startOfQuarter(now) { return new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1); }
function summarize(orders, start) {
  const rows = orders.filter((item) => new Date(item.createdAt) >= start);
  return rows.reduce((result, item) => {
    result.orderCount += 1;
    if (["PAID", "SHIPPED", "RECEIVED"].includes(item.status)) result.orderAmountFen += item.payAmountFen;
    if (item.isPerformanceRecorded) result.performanceFen += item.performanceFen;
    return result;
  }, { orderCount: 0, orderAmountFen: 0, performanceFen: 0 });
}

function paginate(rows, options) {
  const page = Math.max(1, Number(options && options.page) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(options && options.pageSize) || 15));
  const list = rows.slice((page - 1) * pageSize, page * pageSize);
  return { list, page, pageSize, total: rows.length, hasMore: page * pageSize < rows.length, truncated: false };
}

function filterMembers(rows, options) {
  const keyword = String(options && options.keyword || "").trim().toLowerCase();
  return rows.filter((item) => {
    if (options && options.participantStatus && item.participantStatus !== options.participantStatus) return false;
    if (options && options.identityLevel && item.identityLevel !== options.identityLevel) return false;
    if (options && options.depthScope === "DIRECT" && item.depth !== 1) return false;
    if (options && options.depthScope === "SECOND" && item.depth !== 2) return false;
    if (options && options.depthScope === "DEEP" && item.depth < 3) return false;
    if (!keyword) return true;
    return item.nickname.toLowerCase().includes(keyword) || item.maskedPhone.slice(-4).includes(keyword);
  });
}

function getScenarioData(scenario) {
  const members = buildMembers(); const orders = buildOrders();
  if (scenario === "empty") return { members: [], orders: [] };
  if (scenario === "small") return { members: members.slice(0, 3).concat(members.slice(6, 9)), orders: orders.slice(0, 6) };
  return { members, orders };
}

function createBusinessPreview(scenario) {
  const data = getScenarioData(scenario);
  return {
    getMyDashboard() {
      const directCount = data.members.filter((item) => item.depth === 1).length;
      const effectiveOrders = data.orders.filter((item) => item.isPerformanceRecorded).length;
      const quarterPerformanceFen = data.members.filter((item) => item.depth === 1).reduce((total, item) => total + item.quarterBusinessPerformanceFen, 0);
      return Promise.resolve({
        profile: { _id: "preview-current-user", nickname: "臻颜经营者", maskedPhone: "138****2026", identityLevel: "CITY", settlementLevel: "CITY", participantStatus: ACTIVE, inviteCode: "ZY2026" },
        quarterProgress: { periodKey: "2026-Q3", performanceFen: quarterPerformanceFen, settlementLevel: "CITY", nextLevel: "PROVINCE", nextThresholdFen: 100000000, remainingFen: Math.max(0, 100000000 - quarterPerformanceFen), completionPercent: Math.round(quarterPerformanceFen / 1000000), highestReached: false },
        walletSummary: { availableBalanceFen: 286500, frozenBalanceFen: 0 },
        rewardSummary: { pendingAmountFen: 125000, settledAmountFen: 486500, categories: [{ rewardType: "DIRECT_REWARD", pendingAmountFen: 75000, settledAmountFen: 320000 }, { rewardType: "CITY_UMBRELLA_REWARD", pendingAmountFen: 50000, settledAmountFen: 86500 }, { rewardType: "TEAM_REWARD", pendingAmountFen: 0, settledAmountFen: 80000 }] },
        orderSummary: { counts: { PENDING_PAYMENT: 1, PAYMENT_REVIEW: 1, PAID: 1, SHIPPED: 1, RECEIVED: effectiveOrders, REFUND: 3 } },
        teamSummary: { quarterPerformanceFen, effectiveOrderCount: effectiveOrders, directCount, teamCount: data.members.length, activeTeamCount: data.members.filter((item) => item.participantStatus === ACTIVE).length, inactiveTeamCount: data.members.filter((item) => item.participantStatus === "INACTIVE").length },
        referrerSummary: { nickname: "林岚", identityLevel: "PROVINCE", maskedPhone: "139****6618", canCopyPhone: true, contactPhone: "13912346618", boundAt: isoDaysAgo(420, 10) }
      });
    },
    listMyDirectMembers(options) { const result = paginate(filterMembers(data.members.filter((item) => item.depth === 1), options), options); result.periodKey = "2026-Q3"; return Promise.resolve(result); },
    listMyTeamMembers(options) { const result = paginate(filterMembers(data.members, options), options); result.periodKey = "2026-Q3"; return Promise.resolve(result); },
    getMyTeamMemberDetail(options) {
      const member = data.members.find((item) => item._id === String(options && options.targetUserId || ""));
      if (!member) return Promise.reject(new Error("无权查看该成员经营档案"));
      return Promise.resolve({ member: Object.assign({}, member), periodKey: "2026-Q3" });
    },
    listMyTeamOrders(options) {
      const result = paginate(data.orders, options); const now = new Date();
      result.summaries = { today: summarize(data.orders, startOfToday(now)), month: summarize(data.orders, startOfMonth(now)), quarter: summarize(data.orders, startOfQuarter(now)) };
      return Promise.resolve(result);
    }
  };
}

module.exports = { createBusinessPreview, buildMembers, buildOrders, filterMembers };
