// Response contract for the page's pagination, timeout and refresh tests.
function response(page, total, hasMore, rows, indirect = 0) {
  return { page, total, hasMore, list: rows.map(r => ({ nickname: "会员", identityLevel: "MEMBER", depth: 1, ...r })),
    overview: { counts: { total: total + indirect, direct: total, indirect, newMembers: 0, pending: 0 }, level: "MEMBER",
      inviteCode: "MEMBER12", formal: false, cards: [], lifetimeFen: 0, weekFen: null, monthFen: null } };
}
module.exports = { response };
