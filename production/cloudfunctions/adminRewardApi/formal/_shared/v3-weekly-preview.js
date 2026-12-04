// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { weeklySettlementDate } = require("./v3-weekly-period");
const { calculateDirectRewardFen, V3_FINANCE_RULE_VERSION } = require("./v3-direct-reward");
const { calculateTeamRewardFen } = require("./v3-team-peer-reward");

function fail(code) { throw Object.assign(new Error(code), { code }); }
function uniqueMap(rows) {
  if (!Array.isArray(rows)) fail("V3_WEEK_SNAPSHOT_INVALID");
  const map = new Map();
  for (const row of rows) {
    if (!row || typeof row._id !== "string" || !row._id || map.has(row._id)) fail("V3_WEEK_SNAPSHOT_INVALID");
    map.set(row._id, row);
  }
  return map;
}
function add(total, amount) {
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(total + amount)) fail("V3_WEEK_AMOUNT_INVALID");
  return total + amount;
}

// Preview only. Caller must provide a complete, fenced snapshot of events and
// related records; this function neither proves completeness nor posts funds.
function previewSimulatedWeeklyRewards({ settlementDate, events, tasks, directSources, directRewards, marketSources, teamRewards }) {
  if (typeof settlementDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(settlementDate)) fail("V3_WEEK_DATE_INVALID");
  const date = new Date(`${settlementDate}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== settlementDate || date.getUTCDay() !== 3) fail("V3_WEEK_DATE_INVALID");
  const eventMap = uniqueMap(events), taskMap = uniqueMap(tasks), directMap = uniqueMap(directSources);
  const directRewardMap = uniqueMap(directRewards), marketMap = uniqueMap(marketSources), teamMap = uniqueMap(teamRewards);
  let directTotalFen = 0, teamTotalFen = 0, directCount = 0, teamCount = 0;
  const expectedDirect = new Set(), expectedTeam = new Set();
  for (const event of eventMap.values()) {
    if (event.domain !== "V3" || event.type !== "ORDER_RECEIVED" || event._id !== `ORDER_RECEIVED:${event.orderId}`
      || event.baseline !== "V3-BUSINESS-BASELINE-20261031-REV2" || !Array.isArray(event.ancestorMemberIds)
      || typeof event.buyerMemberId !== "string" || !event.buyerMemberId.trim()
      || event.ancestorMemberIds.some((id) => typeof id !== "string" || !id.trim() || id !== id.trim())
      || new Set(event.ancestorMemberIds).size !== event.ancestorMemberIds.length || event.ancestorMemberIds.includes(event.buyerMemberId)
      || !Number.isSafeInteger(event.amountFen) || event.amountFen <= 0 || event.marketTaskRequired !== true) fail("V3_WEEK_EVENT_INVALID");
    if (weeklySettlementDate(event.receivedAt) !== settlementDate) fail("V3_WEEK_EVENT_OUTSIDE_PERIOD");
    for (const kind of ["DIRECT_SIMULATION", "MARKET_SIMULATION"]) {
      const id = `V3_TASK:${kind}:${event._id}`, task = taskMap.get(id);
      if (!task || task.domain !== "V3" || task.eventId !== event._id || task.kind !== kind || task.status !== "DONE") fail("V3_WEEK_TASK_INCOMPLETE");
    }
    if (event.rewardConfigSnapshot && typeof event.rewardConfigSnapshot.directEligible !== "boolean") fail("V3_WEEK_EVENT_INVALID");
    if (event.performanceConfigSnapshot && typeof event.performanceConfigSnapshot.teamPerformanceEligible !== "boolean") fail("V3_WEEK_EVENT_INVALID");
    const directEligible = !event.rewardConfigSnapshot || event.rewardConfigSnapshot.directEligible;
    const teamEligible = !event.performanceConfigSnapshot || event.performanceConfigSnapshot.teamPerformanceEligible;
    const beneficiary = directEligible ? event.ancestorMemberIds[0] || null : null;
    const directId = `V3_SIM_DIRECT:${event._id}`, source = directMap.get(directId);
    const directAmount = beneficiary ? calculateDirectRewardFen(event.amountFen) : 0;
    if (!source || source.domain !== "V3" || source.fundDomain !== "TEST_SIMULATION" || source.eventId !== event._id
      || source.beneficiaryMemberId !== beneficiary || source.amountFen !== directAmount || source.settlementDate !== settlementDate) fail("V3_WEEK_DIRECT_INVALID");
    if (beneficiary) {
      const reward = directRewardMap.get(directId); expectedDirect.add(directId);
      if (!reward || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION" || reward.isTestData !== true
        || reward.type !== "DIRECT" || reward.eventId !== event._id || reward.orderId !== event.orderId
        || reward.beneficiaryMemberId !== beneficiary || reward.amountFen !== directAmount || reward.settlementDate !== settlementDate
        || reward.status !== "PENDING_WEEKLY_SETTLEMENT" || reward.ruleVersion !== V3_FINANCE_RULE_VERSION) fail("V3_WEEK_DIRECT_INVALID");
      directCount++; directTotalFen = add(directTotalFen, reward.amountFen);
    }
    const market = marketMap.get(`V3_SIM_MARKETS:${event._id}`);
    if (!market || market.domain !== "V3" || market.fundDomain !== "TEST_SIMULATION" || market.isTestData !== true
      || market.eventId !== event._id || market.orderId !== event.orderId || market.buyerMemberId !== event.buyerMemberId
      || market.amountFen !== event.amountFen || !(market.receivedAt instanceof Date) || market.receivedAt.getTime() !== event.receivedAt.getTime()
      || market.week !== settlementDate || market.weeklyStatus !== "READY" || market.teamRewardsRequired !== true
      || !Array.isArray(market.recipients) || (!teamEligible && market.recipients.length)) fail("V3_WEEK_MARKET_INVALID");
    for (const recipient of market.recipients) {
      if (!recipient || typeof recipient.memberId !== "string" || !recipient.memberId || recipient.memberId === event.buyerMemberId
        || !event.ancestorMemberIds.includes(recipient.memberId) || !["DISTRICT", "CITY", "PROVINCE"].includes(recipient.level)) fail("V3_WEEK_MARKET_INVALID");
      const id = `V3_SIM_TEAM:${event._id}:${recipient.memberId}`, reward = teamMap.get(id);
      if (expectedTeam.has(id)) fail("V3_WEEK_MARKET_INVALID");
      expectedTeam.add(id);
      if (!reward || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION" || reward.isTestData !== true
        || reward.type !== "TEAM" || reward.eventId !== event._id || reward.orderId !== event.orderId
        || reward.beneficiaryMemberId !== recipient.memberId || reward.level !== recipient.level
        || reward.amountFen !== calculateTeamRewardFen(event.amountFen, recipient.level) || reward.settlementDate !== settlementDate
        || reward.status !== "PENDING_WEEKLY_SETTLEMENT" || reward.ruleVersion !== V3_FINANCE_RULE_VERSION) fail("V3_WEEK_TEAM_INVALID");
      teamCount++; teamTotalFen = add(teamTotalFen, reward.amountFen);
    }
  }
  if (directMap.size !== eventMap.size || marketMap.size !== eventMap.size || directRewardMap.size !== expectedDirect.size
    || teamMap.size !== expectedTeam.size || taskMap.size !== eventMap.size * 2) fail("V3_WEEK_SNAPSHOT_INVALID");
  return { settlementDate, eventCount: eventMap.size, directCount, directTotalFen, teamCount, teamTotalFen,
    fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY" };
}
module.exports = { previewSimulatedWeeklyRewards };
