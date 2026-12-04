const test = require("node:test");
const assert = require("node:assert/strict");
const { A, B, C, boundAt, fixture } = require("./fixture");

function denied(response, code = "FORBIDDEN") {
  assert.strictEqual(response.success, false);
  assert.strictEqual(response.code, code);
  assert.deepEqual(Object.keys(response).sort(), ["code", "message", "success"]);
  if (code === "FORBIDDEN") assert.equal(response.message, "无权查看该成员");
}

async function listedKey(db, viewer, child) {
  const response = await db.dashboard(viewer, { view: "members", scope: "direct" });
  assert.equal(response.success, true, JSON.stringify(response));
  assert.equal(response.data.total, 1);
  const [row] = response.data.list;
  assert.equal(row.nickname, child.nickname);
  assert.ok(row.key);
  return row.key;
}

test("legacy: B can read its formally bound direct member A", async t => {
  const db = fixture(t, [[B, A]]);
  const result = await db.legacy(B, A, { scope: "direct" });
  assert.deepEqual(result, { success: true, data: { member: {
    nickname: A.nickname, avatarUrl: A.avatarUrl, identityLevel: "MEMBER",
    participantStatus: "ACTIVE", depth: 1, boundAt
  } } });
});

test("legacy: both proofs resolve before the relationship denies B access to its own parent A", async t => {
  const db = fixture(t, [[C, A], [A, B]]);
  denied(await db.legacy(B, A));
  const hits = db.reads.map(({ table, ids }) => [table, ids]);
  assert.deepEqual(hits, [
    ["users", [B.userId]],
    ["v3EconomicMembers", [B.memberId]], ["v3InitialMemberIdentities", [B.proofId]],
    ["users", [A.userId]],
    ["v3EconomicMembers", [A.memberId]], ["v3InitialMemberIdentities", [A.proofId]],
    ["v3ReferralRelations", ["V3_RELATION:" + A.memberId]],
    ["v3EconomicMembers", [C.memberId]], ["v3ReferralRelations", []]
  ]);
  assert.deepEqual(db.reads[0].filter, { openid: B.openid });
  assert.deepEqual(db.reads.at(-1).filter, { _id: "V3_RELATION:" + C.memberId });
});

test("legacy: direct-only lookup also denies B when A is formally bound under C", async t => {
  const db = fixture(t, [[C, A], [A, B]]);
  const response = await db.legacy(B, A, { scope: "direct" });
  assert.deepEqual(response, { success: false, code: "FORBIDDEN", message: "只能查看直属成员的资料" });
});

test("dashboard: a listed direct member key opens A in both warm and refreshed lookups", async t => {
  const db = fixture(t, [[B, A]]);
  const key = await listedKey(db, B, A);
  for (const refresh of [false, true]) {
    const response = await db.dashboard(B, { view: "member", memberKey: key, refresh });
    assert.equal(response.success, true, JSON.stringify(response));
    const { member } = response.data;
    assert.equal(member.key, key);
    assert.equal(member.nickname, A.nickname);
    assert.equal(member.depth, 1);
    assert.equal(+member.boundAt, +boundAt);
    for (const field of ["openid", "userId", "phone"]) assert.equal(Object.hasOwn(member, field), false);
  }
});

test("dashboard: B has an empty team and cannot reuse C's legitimately issued key for A", async t => {
  const db = fixture(t, [[C, A], [A, B]]);
  const key = await listedKey(db, C, A);
  const authorized = await db.dashboard(C, { view: "member", memberKey: key });
  assert.equal(authorized.data.member.nickname, A.nickname);
  const own = await db.dashboard(B, { view: "members" });
  assert.equal(own.data.overview.counts.total, 0);
  assert.deepEqual(own.data.list, []);
  denied(await db.dashboard(B, { view: "member", memberKey: key }));
});

test("dashboard: a raw member ID in the key field is rejected even for an authorized child", async t => {
  const db = fixture(t, [[B, A]]);
  const key = await listedKey(db, B, A);
  assert.notEqual(key, A.memberId);
  denied(await db.dashboard(B, { view: "member", memberKey: A.memberId }));
});

test("identity: neither detail action accepts business parameters in place of WXContext", async t => {
  const db = fixture(t, [[B, A]]);
  const key = await listedKey(db, B, A);
  const clientIdentity = { openid: B.openid, memberId: B.memberId, userId: B.userId };
  db.reads.length = 0;
  denied(await db.legacy(null, A, clientIdentity), "WECHAT_IDENTITY_NOT_AVAILABLE");
  denied(await db.dashboard(null, { view: "member", memberKey: key, ...clientIdentity }), "WECHAT_IDENTITY_NOT_AVAILABLE");
  assert.equal(db.reads.length, 0);
});

test("identity: a missing viewer proof prevents both detail actions from proceeding", async t => {
  const db = fixture(t, [[C, A], [B, C]], tables => {
    tables.v3InitialMemberIdentities = tables.v3InitialMemberIdentities.filter(p => p.userId !== B.userId);
  });
  const key = await listedKey(db, C, A);
  denied(await db.legacy(B, A), "V3_MEMBER_NOT_READY");
  denied(await db.dashboard(B, { view: "member", memberKey: key }), "V3_MEMBER_NOT_READY");
});

test("identity: an existing legacy target with another member's initial proof fails before relation lookup", async t => {
  const db = fixture(t, [[B, A]], tables => {
    tables.v3InitialMemberIdentities.find(p => p.userId === A.userId).memberId = B.memberId;
  });
  denied(await db.legacy(B, A), "V3_MEMBER_NOT_READY");
  assert.ok(db.reads.some(read => read.ids.includes(A.proofId)));
  assert.ok(!db.reads.some(read => read.table === "v3ReferralRelations"));
});
