const assert = require("assert");
const { getV3AncestorIds } = require("../../cloudfunctions/shared/v3-referral-chain");

function transaction(rows) {
  return { collection(name) {
    assert.strictEqual(name, "v3EconomicMembers");
    return { where: ({ _id }) => ({ limit: () => ({ get: async () => ({ data: rows.filter((item) => item._id === _id) }) }) }) };
  } };
}
const member = (id, parent, domain = "V3") => ({ _id: id, domain, referrerMemberId: parent });

async function main() {
  assert.deepStrictEqual(await getV3AncestorIds(transaction([member("a", "b"), member("b", "c"), member("c", "")]), "a"), ["b", "c"]);
  assert.deepStrictEqual(await getV3AncestorIds(transaction([member("a", "")]), "a"), []);
  await assert.rejects(getV3AncestorIds(transaction([member("a", "a")]), "a"), { code: "V3_REFERRAL_CYCLE" });
  await assert.rejects(getV3AncestorIds(transaction([member("a", "b"), member("b", "c"), member("c", "b")]), "a"), { code: "V3_REFERRAL_CYCLE" });
  await assert.rejects(getV3AncestorIds(transaction([member("a", "b")]), "a"), { code: "V3_REFERRAL_MEMBER_INVALID" });
  await assert.rejects(getV3AncestorIds(transaction([member("a", "b"), member("b", "", "V2")]), "a"), { code: "V3_REFERRAL_MEMBER_INVALID" });
  const longChain = Array.from({ length: 102 }, (_, i) => member(String(i), i < 101 ? String(i + 1) : ""));
  await assert.rejects(getV3AncestorIds(transaction(longChain), "0"), { code: "V3_REFERRAL_DEPTH_EXCEEDED" });
  console.log("V3 referral chain tests passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
