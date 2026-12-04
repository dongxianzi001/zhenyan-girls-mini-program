const Module = require("node:module");
const assert = require("node:assert/strict");
require("mingo/init/system");
const { aggregate, Query } = require("mingo");
const { TEST_ENV_ID } = require("../../cloudfunctions/referralApi/_shared/test-runtime");

const boundAt = new Date("2026-01-12T08:00:00Z");
const testDomain = { domain: "V3", fundDomain: "TEST_SIMULATION", isTestData: true };

function synthetic(label) {
  const userId = "synthetic-user-" + label;
  return {
    userId, memberId: "V3_MEMBER:" + userId, proofId: "INITIAL_MEMBER:" + userId,
    openid: "offline-only-" + label, nickname: "Synthetic " + label,
    avatarUrl: "offline-avatar-" + label
  };
}

const A = synthetic("A"), B = synthetic("B"), C = synthetic("C");

function makeTables(edges) {
  const people = [A, B, C];
  return {
    users: people.map(p => ({
      _id: p.userId, openid: p.openid, nickname: p.nickname, avatarUrl: p.avatarUrl,
      status: "active", phone: "private-fixture-" + p.userId
    })),
    v3EconomicMembers: people.map(p => ({
      ...testDomain, _id: p.memberId, userId: p.userId, identityLevel: "MEMBER",
      lifetimePerformanceFen: 0, referrerMemberId: edges.find(([, child]) => child === p)?.[0].memberId || ""
    })),
    v3InitialMemberIdentities: people.map(p => ({
      ...testDomain, _id: p.proofId, memberId: p.memberId, userId: p.userId,
      type: "INITIAL_MEMBER", level: "MEMBER", createdAt: boundAt, effectiveAt: boundAt
    })),
    v3ReferralRelations: edges.map(([parent, child]) => ({
      ...testDomain, _id: "V3_RELATION:" + child.memberId, memberId: child.memberId,
      referrerMemberId: parent.memberId, boundAt
    })),
    v3ReferralCandidates: []
  };
}

// Only the SDK transports are replaced. Both handlers construct and execute their own queries.
function fixture(t, edges, prepare = () => {}) {
  const tables = makeTables(edges);
  prepare(tables);
  const before = structuredClone(tables);
  const reads = [];
  let openid;
  function rows(name) {
    assert.ok(Object.hasOwn(tables, name), "Unexpected collection: " + name);
    return tables[name];
  }
  const readDb = {
    collection: name => ({
      where: filter => ({
        limit: n => ({
          async get() {
            const data = new Query(filter).find(rows(name)).limit(n).all();
            reads.push({ table: name, filter, ids: data.map(row => row._id) });
            return { data };
          }
        })
      })
    })
  };
  const rawDb = {
    collection: name => ({
      options: () => ({
        aggregate: pipeline => ({
          async end() {
            return { data: aggregate(rows(name), pipeline, { collectionResolver: rows }) };
          }
        })
      })
    })
  };
  const wx = { init() {}, database: () => readDb, getWXContext: () => ({ OPENID: openid }) };
  const raw = { init: () => ({ database: () => rawDb }) };
  const originalRequire = Module.prototype.require;
  t.mock.method(Module.prototype, "require", function (name) {
    if (name === "wx-server-sdk") return wx;
    if (name === "@cloudbase/node-sdk") return raw;
    return originalRequire.call(this, name);
  });
  // Give each case its own handler and dashboard cache, while preserving warm calls within it.
  const handlerPath = require.resolve("../../cloudfunctions/referralApi");
  const dashboardPath = require.resolve("../../cloudfunctions/referralApi/team-dashboard");
  delete require.cache[handlerPath];
  delete require.cache[dashboardPath];
  const { main } = require(handlerPath);
  t.after(() => {
    delete require.cache[handlerPath];
    delete require.cache[dashboardPath];
    assert.deepEqual(tables, before, "a read-only request mutated a fixture");
  });
  async function call(viewer, event) {
    openid = viewer?.openid;
    return main(event, { namespace: TEST_ENV_ID });
  }
  return {
    reads,
    legacy: (viewer, target, extra = {}) => call(viewer, { action: "getMyV3TeamMember", targetUserId: target.userId, ...extra }),
    dashboard: (viewer, params) => call(viewer, { action: "getMyTeamDashboard", ...params })
  };
}

module.exports = { A, B, C, boundAt, fixture };
