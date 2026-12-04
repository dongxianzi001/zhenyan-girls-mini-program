const assert = require("assert");
const { assertAmountAllowed, createWithdrawRequest } = require("../../cloudfunctions/shared/withdraw-service");

async function main() {
  const rules = { enabled: true, minimumAmountFen: 0, maximumAmountFen: 0 };
  assert.throws(() => assertAmountAllowed(9999, rules), { code: "WITHDRAW_AMOUNT_TOO_SMALL" });
  assert.doesNotThrow(() => assertAmountAllowed(10000, rules));
  assert.throws(() => assertAmountAllowed(Number.MAX_SAFE_INTEGER + 1, rules), { code: "INVALID_WITHDRAW_AMOUNT" });
  assert.throws(() => assertAmountAllowed(10000, { ...rules, enabled: false }), { code: "WITHDRAW_DISABLED" });
  assert.throws(() => assertAmountAllowed(10000, { ...rules, minimumAmountFen: 20000 }), { code: "WITHDRAW_AMOUNT_TOO_SMALL" });
  assert.throws(() => assertAmountAllowed(10000, { ...rules, minimumAmountFen: NaN }), { code: "INVALID_WITHDRAW_RULES" });
  let touched = false;
  const db = { runTransaction() { touched = true; throw new Error("unexpected write"); } };
  await assert.rejects(createWithdrawRequest({ db, amountFen: 10000 }), { code: "WITHDRAW_SOURCE_UNVERIFIED" });
  assert.strictEqual(touched, false);
  console.log("Confirmed minimum enforced; unverified sources remain blocked");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
