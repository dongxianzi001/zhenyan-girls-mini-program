// Run only in a local process. The fixture writer uses in-memory settlement handlers.
const fs = require("node:fs");
const path = require("node:path");
const { main } = require("../run");
const target = process.argv[2];
if (!target) throw Error("Supply a new output directory for TEST_ONLY replay inputs");
fs.mkdirSync(target, { recursive: true });
const tables = new Set(["users", "orders", "v3EconomicMembers", "v3InitialMemberIdentities",
  "v3ReferralCandidates", "v3ReferralRelations", "v3EconomicEvents", "v3LifetimeContributions",
  "v3FormalPaymentEvidence", "v3FormalTeamSources", "v3FormalPeerAccruals", "v3FormalSettlementRuns",
  "v3FormalSettlementCredits", "v3FormalWallets", "v3FormalWalletEntries", "v3FormalWithdrawRequests", "v3ReceiptWeeks"]);
function ejson(k, v) { return this[k] instanceof Date ? { $date: +this[k] } : v; }
main((scenario, state, viewer, now) => {
  const rows = [];
  for (const table of tables) for (const row of state[table] || []) {
    const {accountInfoSnapshot,accountInfoEncrypted,bankCardReference,...safeRow}=row;
    rows.push({ _id: [scenario, table, row._id].join("/"), acceptanceTag: "TEST_ONLY", scenario, table, row:safeRow });
  }
  fs.writeFileSync(path.join(target, scenario + ".json"), JSON.stringify(rows, ejson));
}).catch(error => { console.error(error); process.exitCode = 1; });
