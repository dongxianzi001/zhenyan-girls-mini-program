const assert = require("assert");
const { previewSimulatedWeeklyRewards: preview } = require("../../cloudfunctions/shared/v3-weekly-preview");
const date = new Date("2026-10-27T13:59:59.999Z");
const event = { _id: "ORDER_RECEIVED:o", orderId: "o", domain: "V3", type: "ORDER_RECEIVED", baseline: "V3-BUSINESS-BASELINE-20261031-REV2",
  buyerMemberId: "buyer", ancestorMemberIds: ["district", "city"], amountFen: 995000, receivedAt: date, marketTaskRequired: true };
const tasks = ["DIRECT_SIMULATION", "MARKET_SIMULATION"].map((kind) => ({ _id: `V3_TASK:${kind}:${event._id}`, domain: "V3", eventId: event._id, kind, status: "DONE" }));
const directSource = { _id: `V3_SIM_DIRECT:${event._id}`, domain: "V3", fundDomain: "TEST_SIMULATION", eventId: event._id,
  beneficiaryMemberId: "district", amountFen: 199000, settlementDate: "2026-10-28" };
const common = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId: event._id, orderId: "o", settlementDate: "2026-10-28",
  status: "PENDING_WEEKLY_SETTLEMENT", ruleVersion: "V3_FINANCE_20261013_1" };
const direct = { ...common, _id: directSource._id, type: "DIRECT", beneficiaryMemberId: "district", amountFen: 199000 };
const market = { _id: `V3_SIM_MARKETS:${event._id}`, domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true, eventId: event._id,
  orderId: "o", buyerMemberId: "buyer", amountFen: 995000, receivedAt: date, week: "2026-10-28", weeklyStatus: "READY",
  teamRewardsRequired: true, recipients: [{ memberId: "district", level: "DISTRICT" }, { memberId: "city", level: "CITY" }] };
const team = market.recipients.map((recipient, i) => ({ ...common, _id: `V3_SIM_TEAM:${event._id}:${recipient.memberId}`,
  type: "TEAM", beneficiaryMemberId: recipient.memberId, level: recipient.level, amountFen: i ? 49750 : 29850 }));
const input = { settlementDate: "2026-10-28", events: [event], tasks, directSources: [directSource], directRewards: [direct], marketSources: [market], teamRewards: team };
const copy = () => structuredClone(input);
assert.deepStrictEqual(preview(copy()), { settlementDate: "2026-10-28", eventCount: 1, directCount: 1, directTotalFen: 199000,
  teamCount: 2, teamTotalFen: 79600, fundDomain: "TEST_SIMULATION", isTestData: true, status: "PREVIEW_ONLY" });
let invalid = copy(); invalid.tasks[0].status = "PENDING";
assert.throws(() => preview(invalid), { code: "V3_WEEK_TASK_INCOMPLETE" });
invalid = copy(); invalid.teamRewards.pop();
assert.throws(() => preview(invalid), { code: "V3_WEEK_TEAM_INVALID" });
invalid = copy(); invalid.directRewards[0].fundDomain = "FORMAL";
assert.throws(() => preview(invalid), { code: "V3_WEEK_DIRECT_INVALID" });
invalid = copy(); invalid.teamRewards[0].amountFen++;
assert.throws(() => preview(invalid), { code: "V3_WEEK_TEAM_INVALID" });
invalid = copy(); invalid.teamRewards.push(invalid.teamRewards[0]);
assert.throws(() => preview(invalid), { code: "V3_WEEK_SNAPSHOT_INVALID" });
invalid = copy(); invalid.events[0].receivedAt = new Date("2026-10-27T14:00:00.000Z");
invalid.marketSources[0].receivedAt = invalid.events[0].receivedAt;
assert.strictEqual(preview(invalid).eventCount, 1);
invalid = copy(); invalid.events[0].marketTaskRequired = false;
assert.throws(() => preview(invalid), { code: "V3_WEEK_EVENT_INVALID" });
invalid = copy(); invalid.marketSources[0].recipients.push(invalid.marketSources[0].recipients[0]);
assert.throws(() => preview(invalid), { code: "V3_WEEK_MARKET_INVALID" });
invalid = copy(); invalid.events[0].ancestorMemberIds = [];
invalid.directSources[0].beneficiaryMemberId = null; invalid.directSources[0].amountFen = 0;
invalid.directRewards = []; invalid.marketSources[0].recipients = []; invalid.teamRewards = [];
assert.strictEqual(preview(invalid).directCount, 0);
invalid = copy(); invalid.events[0].ancestorMemberIds = [null];
assert.throws(() => preview(invalid), { code: "V3_WEEK_EVENT_INVALID" });
invalid = copy(); invalid.settlementDate = "2026-10-29";
assert.throws(() => preview(invalid), { code: "V3_WEEK_DATE_INVALID" });
invalid = copy(); invalid.events[0].rewardConfigSnapshot = { directEligible: false };
invalid.directSources[0].beneficiaryMemberId = null; invalid.directSources[0].amountFen = 0; invalid.directRewards = [];
assert.strictEqual(preview(invalid).directTotalFen, 0);
invalid.directRewards = [direct];
assert.throws(() => preview(invalid), { code: "V3_WEEK_SNAPSHOT_INVALID" });
invalid = copy(); invalid.events[0].performanceConfigSnapshot = { teamPerformanceEligible: false };
invalid.marketSources[0].recipients = []; invalid.teamRewards = [];
assert.strictEqual(preview(invalid).teamTotalFen, 0);
invalid.marketSources[0].recipients = [market.recipients[0]];
assert.throws(() => preview(invalid), { code: "V3_WEEK_MARKET_INVALID" });
invalid = copy(); invalid.events[0].rewardConfigSnapshot = {};
assert.throws(() => preview(invalid), { code: "V3_WEEK_EVENT_INVALID" });
console.log("V3 simulated weekly preview tests passed");
