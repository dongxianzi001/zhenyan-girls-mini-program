// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { isFormalOrderRuntime, matchesFundDomain } = require("./v3-formal-order-runtime");

function isFormalMonthlyRuntime(env, context) {
  return env?.V3_FORMAL_MONTHLY_RELEASE === "enabled" && isFormalOrderRuntime(env, context);
}

function formalMonthlyFields(formal) {
  return formal ? { fundDomain: "FORMAL", isTestData: false } : {};
}

module.exports = { isFormalMonthlyRuntime, matchesFundDomain, formalMonthlyFields };
