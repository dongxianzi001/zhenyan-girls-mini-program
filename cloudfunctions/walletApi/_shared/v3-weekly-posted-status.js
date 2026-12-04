// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { validReadyTeamPosting } = require("./v3-weekly-team-ready-proof");
const { itemHash } = require("./v3-weekly-snapshot-stage");
const { calculateTeamRewardFen } = require("./v3-team-peer-reward");

function matchesRewardSource(row, item, reward, source) {
  if (!item || !reward || !source || reward.domain !== "V3" || reward.fundDomain !== "TEST_SIMULATION"
    || reward.isTestData !== true || reward.status !== "PENDING_WEEKLY_SETTLEMENT" || reward.type !== row.type
    || reward.settlementDate !== row.settlementDate || reward.eventId !== row.eventId || reward.orderId !== item.orderId
    || reward.beneficiaryMemberId !== row.beneficiaryMemberId || reward.amountFen !== row.amountFen
    || reward.ruleVersion !== item.ruleVersion || source.domain !== "V3" || source.fundDomain !== "TEST_SIMULATION"
    || source.eventId !== row.eventId) return false;
  if (row.type === "DIRECT") {
    return row.rewardId === `V3_SIM_DIRECT:${row.eventId}` && source.isTestData !== false
      && source.settlementDate === row.settlementDate && source.beneficiaryMemberId === row.beneficiaryMemberId
      && source.amountFen === row.amountFen;
  }
  return row.rewardId === `V3_SIM_TEAM:${row.eventId}:${row.beneficiaryMemberId}` && reward.level === item.level
    && ["DISTRICT", "CITY", "PROVINCE"].includes(item.level) && source.isTestData === true && source.orderId === item.orderId
    && source.week === row.settlementDate && source.weeklyStatus === "READY" && source.teamRewardsRequired === true
    && Number.isSafeInteger(source.amountFen) && source.amountFen > 0 && calculateTeamRewardFen(source.amountFen, item.level) === row.amountFen
    && Array.isArray(source.recipients)
    && source.recipients.filter((recipient) => recipient && recipient.memberId === row.beneficiaryMemberId && recipient.level === item.level).length === 1;
}

async function simulatedWeeklyPostingStatuses(db, records) {
  const readBatches = async (collectionName, ids) => {
    const unique = [...new Set(ids.filter((id) => typeof id === "string"))], groups = [];
    for (let i = 0; i < unique.length; i += 20) groups.push(unique.slice(i, i + 20));
    const found = await Promise.all(groups.map((part) => db.collection(collectionName).where({ _id: db.command.in(part) }).limit(part.length).get()));
    return new Map(found.flatMap((result) => result.data).filter(Boolean).map((item) => [item._id, item]));
  };
  const combined = records.filter((row) => row.runId === `V3_SIM_WEEK:${row.settlementDate}`);
  const direct = records.filter((row) => row.type === "DIRECT" && row.runId === `V3_SIM_DIRECT_WEEK:${row.settlementDate}`);
  const team = records.filter((row) => row.type === "TEAM" && row.runId === `V3_SIM_TEAM_EVENT:${row.settlementDate}:${row.eventId}`);
  const directRows = [...direct, ...combined.filter((row) => row.type === "DIRECT")];
  const teamRows = [...team, ...combined.filter((row) => row.type === "TEAM" && typeof row.eventId === "string")];
  const [combinedRuns, combinedItems, directRuns, directItems, teamRuns, teamItems, directRewards, directSources, teamRewards, markets] = await Promise.all([
    readBatches("v3SimulatedWeeklyRuns", combined.map((row) => row.runId)),
    readBatches("v3SimulatedWeeklyItems", combined.map((row) => row.itemId)),
    readBatches("v3SimulatedDirectWeeklyRuns", direct.map((row) => row.runId)),
    readBatches("v3SimulatedDirectWeeklyItems", direct.map((row) => row.itemId)),
    readBatches("v3SimulatedTeamEventRuns", team.map((row) => row.runId)),
    readBatches("v3SimulatedTeamEventItems", team.map((row) => row.itemId)),
    readBatches("v3SimulatedDirectRewards", directRows.map((row) => row.rewardId)),
    readBatches("v3SimulatedDirectSources", directRows.map((row) => row.rewardId)),
    readBatches("v3SimulatedTeamRewards", teamRows.map((row) => row.rewardId)),
    readBatches("v3SimulatedMarketSources", teamRows.map((row) => `V3_SIM_MARKETS:${row.eventId}`))
  ]);
  return records.map((row) => {
    const sourceMatches = (item) => row.type === "DIRECT"
      ? matchesRewardSource(row, item, directRewards.get(row.rewardId), directSources.get(row.rewardId))
      : matchesRewardSource(row, item, teamRewards.get(row.rewardId), markets.get(`V3_SIM_MARKETS:${row.eventId}`));
    if (row.type === "TEAM" && row.runId === `V3_SIM_TEAM_EVENT:${row.settlementDate}:${row.eventId}`) {
      const item = teamItems.get(row.itemId);
      return validReadyTeamPosting({ posted: row, run: teamRuns.get(row.runId), item, settlementDate: row.settlementDate }) && sourceMatches(item)
        ? "COMPLETE" : "UNVERIFIED";
    }
    const independent = row.type === "DIRECT" && row.runId === `V3_SIM_DIRECT_WEEK:${row.settlementDate}`;
    const run = (independent ? directRuns : combinedRuns).get(row.runId);
    if (!run || (!independent && row.runId !== `V3_SIM_WEEK:${row.settlementDate}`) || run.domain !== "V3"
      || run.fundDomain !== "TEST_SIMULATION" || run.isTestData !== true || run.settlementDate !== row.settlementDate) return "UNVERIFIED";
    const item = (independent ? directItems : combinedItems).get(row.itemId);
    const itemPrefix = independent ? "V3_SIM_DIRECT_WEEK_ITEM" : "V3_SIM_WEEK_ITEM";
    if (!item || item.domain !== "V3" || item.fundDomain !== "TEST_SIMULATION" || item.isTestData !== true
      || !["DIRECT", "TEAM"].includes(row.type) || row.type !== item.type
      || item.runId !== row.runId || !Number.isSafeInteger(item.index) || item.index < 0 || row.itemId !== `${itemPrefix}:${row.settlementDate}:${item.index}`
      || row._id !== `V3_SIM_WEEK_POSTED:${item.rewardId}` || row.rewardId !== item.rewardId || row.eventId !== item.eventId
      || row.beneficiaryMemberId !== item.beneficiaryMemberId || row.amountFen !== item.amountFen || row.itemHash !== item.itemHash
      || !Number.isSafeInteger(item.amountFen) || item.amountFen < 0
      || !/^[a-f0-9]{64}$/.test(run.snapshotDigest || "") || !Array.isArray(run.itemHashes) || run.itemHashes.length !== run.itemCount
      || !Number.isSafeInteger(run.nextIndex) || run.nextIndex > run.itemCount || item.index >= run.nextIndex
      || run.itemHashes[item.index] !== item.itemHash || itemHash(item, run.snapshotDigest) !== item.itemHash || !sourceMatches(item)) return "UNVERIFIED";
    if (run.status === "SIMULATION_COMPLETE" && run.snapshotVerified === true && Number.isSafeInteger(run.itemCount)
      && run.itemCount >= 0 && run.nextIndex === run.itemCount && run.completedAt instanceof Date
      && Number.isFinite(run.completedAt.getTime())) return "COMPLETE";
    return run.status === "PREPARING" || run.status === "VERIFIED" ? "PROCESSING" : "UNVERIFIED";
  });
}

module.exports = { simulatedWeeklyPostingStatuses };
