const assert = require("assert");
const { initial } = require("./run");
const { validateDirectSource } = require("../../cloudfunctions/shared/v3-weekly-direct-source");
const state = initial();
const args = { settlementDate: "2026-10-28", event: state.v3EconomicEvents[0], order: state.orders[0],
  task: state.v3EconomicTasks[0], source: state.v3SimulatedDirectSources[0], reward: state.v3SimulatedDirectRewards[0] };
assert.strictEqual(validateDirectSource(args).amountFen, 9000);
assert.throws(() => validateDirectSource({ ...args, source: { ...args.source, amountFen: 9001 } }), /V3_WEEK_DIRECT_INVALID/);
assert.throws(() => validateDirectSource({ ...args, reward: { ...args.reward, fundDomain: "FORMAL" } }), /V3_WEEK_DIRECT_INVALID/);
assert.throws(() => validateDirectSource({ ...args, task: { ...args.task, status: "PENDING" } }), /V3_WEEK_DIRECT_INVALID/);
assert.throws(() => validateDirectSource({ ...args, order: { ...args.order, status: "SHIPPED" } }), /V3_WEEK_DIRECT_INVALID/);
console.log("Independent DIRECT source validation passed");
