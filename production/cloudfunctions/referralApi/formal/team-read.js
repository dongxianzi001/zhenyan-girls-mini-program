const { createHash } = require("crypto");
const { weeklySettlementDate } = require("./_shared/v3-weekly-period");
const { referralFundScope } = require("./_shared/v3-referral-candidate");

function check(value) {
  if (!value) throw Object.assign(new Error("团队来源记录需要核对，请稍后刷新"), {
    isBusinessError: true, code: "V3_TEAM_RECONCILIATION_REQUIRED"
  });
}
function fen(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}
function monthOf(at) {
  check(at instanceof Date && Number.isFinite(+at));
  return new Date(+at + 8 * 3600000).toISOString().slice(0, 7);
}
function token(viewer, id) {
  return createHash("sha256").update(JSON.stringify([viewer, id])).digest("hex").slice(0, 32);
}
function masked(id) {
  return "••••" + String(id).slice(-4);
}
async function read(db, table, filter, fields) {
  const rows = [];
  let cursor;
  for (;;) {
    const where = cursor ? { ...filter, _id: db.command.gt(cursor) } : filter;
    let query = db.collection(table).where(where);
    if (fields) query = query.field(fields);
    const { data } = await query.orderBy("_id", "asc").limit(100).get();
    rows.push(...data);
    if (data.length < 100) return rows;
    const next = data[data.length - 1]._id;
    check(!cursor || next > cursor);
    cursor = next;
  }
}
async function byValues(db, table, field, values, scope, fields) {
  const unique = [...new Set(values)], rows = [];
  for (let i = 0; i < unique.length; i += 20) {
    const filter = { ...scope, [field]: db.command.in(unique.slice(i, i + 20)) };
    // CloudBase limits each "in". Keep the id constraint when adding a cursor.
    if (field === "_id") {
      let query = db.collection(table).where(filter);
      if (fields) query = query.field(fields);
      rows.push(...(await query.limit(20).get()).data);
    } else rows.push(...await read(db, table, filter, fields));
  }
  return rows;
}
function index(rows) {
  return new Map(rows.map(row => [row._id, row]));
}
const levels = ["MEMBER", "DISTRICT", "CITY", "PROVINCE"];
async function directory(db, root, user, formal, month) {
  const scope = { domain: "V3", ...referralFundScope(db, formal) };
  const members = new Map(), children = new Map();
  let frontier = [root._id], depth = 0;
  while (frontier.length) {
    check(++depth <= 101);
    const edges = await byValues(db, "v3ReferralRelations", "referrerMemberId", frontier, scope);
    const nodes = index(await byValues(db, "v3EconomicMembers", "_id", edges.map(e => e.memberId), scope));
    frontier = [];
    for (const e of edges) {
      const m = nodes.get(e.memberId);
      check(m && e._id === "V3_RELATION:" + m._id && m._id === "V3_MEMBER:" + m.userId &&
        m.referrerMemberId === e.referrerMemberId && e.boundAt instanceof Date && levels.includes(m.identityLevel) &&
        m._id !== root._id && !members.has(m._id));
      members.set(m._id, { id: m._id, userId: m.userId, identityLevel: m.identityLevel, depth, boundAt: e.boundAt });
      children.set(e.referrerMemberId, (children.get(e.referrerMemberId) || 0) + 1);
      frontier.push(m._id);
    }
  }
  const pending = await pendingMembers(db,root,user,formal,members);
  const records = [...members.values(), ...pending];
  await hydrate(db, records, root, formal, children);
  records.sort((a, b) => +(b.boundAt || b.verifiedAt) - +(a.boundAt || a.verifiedAt) || a.key.localeCompare(b.key));
  const direct = children.get(root._id) || 0;
  return { records, counts: { total: members.size, direct, indirect: members.size - direct,
    newMembers: [...members.values()].filter(r => monthOf(r.boundAt) === month).length, pending: pending.length } };
}
async function pendingMembers(db,root,user,formal,members=new Map()) {
  const scope={domain:"V3",...referralFundScope(db,formal)};
  const candidates = await read(db, "v3ReferralCandidates", { ...scope, referrerMemberId: root._id });
  const nodes = index(await byValues(db, "v3EconomicMembers", "_id", candidates.map(e => e.memberId), scope));
  const pending = [];
  for (const e of candidates) {
    const m = nodes.get(e.memberId);
    check(m && e._id === "V3_CANDIDATE:" + m._id && m._id === "V3_MEMBER:" + m.userId && m._id !== root._id);
    if (m.referrerMemberId || members.has(m._id)) continue;
    pending.push({ id: m._id, userId: m.userId, identityLevel: m.identityLevel, verifiedAt: e.updatedAt || e.createdAt,
      inviter: user.nickname || "微信用户", pending: true, depth: 0 });
  }
  return pending;
}
async function hydrate(db,records,root,formal,children=new Map()) {
  const profiles = index(await byValues(db, "users", "_id", records.map(r => r.userId), {},
    { _id: true, nickname: true, avatarUrl: true, status: true, isTestData: true, fundDomain: true }));
  const receipts = await byValues(db, "orders", "buyerMemberId", records.filter(r=>r.pending).map(r => r.id),
    { ...referralFundScope(db, formal), economicDomain: "V3", status: "RECEIVED" }, { _id: true, buyerMemberId: true });
  const received = new Set(receipts.map(r => r.buyerMemberId));
  for (const r of records) {
    const profile = profiles.get(r.userId);
    check(profile && !(formal && (profile.isTestData === true || profile.fundDomain === "TEST_SIMULATION")));
    Object.assign(r, { key: token(root._id, r.id), number: masked(r.userId), nickname: profile.nickname || "微信用户",
      avatarUrl: profile.avatarUrl || "", inactive: profile.status !== "active", directCount: children.get(r.id) || 0 });
    if (r.pending) r.received = received.has(r.id);
  }
  return records;
}
module.exports = { check, fen, token, masked, read, byValues, index, levels, directory, pendingMembers, hydrate, monthOf, weeklySettlementDate };
