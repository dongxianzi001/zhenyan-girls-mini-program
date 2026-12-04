// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const FORMAL_PROD_ENV = "cloud1-d0gg4j781065160fc";

function inFormalEnvironment(env, context) {
  const configured = [env?.TCB_ENV, env?.SCF_NAMESPACE].filter(Boolean);
  const reported = context?.namespace;
  return configured.length > 0 && configured.every((value) => value === FORMAL_PROD_ENV)
    && (!reported || reported === FORMAL_PROD_ENV);
}

function isFormalOrderRuntime(env, context) {
  return env?.V3_FORMAL_ORDER_RELEASE === "enabled" && inFormalEnvironment(env, context);
}

function matchesFundDomain(row, formal) {
  if (!row) return false;
  return formal ? row.fundDomain === "FORMAL" && row.isTestData === false
    : row.fundDomain !== "FORMAL" && row.isTestData !== false;
}

function isFormalOrder(order) {
  return order?.economicDomain === "V3" && order.fundDomain === "FORMAL" && order.isTestData === false;
}

function formalCloudFile(fileId) {
  return typeof fileId === "string" && fileId.startsWith(`cloud://${FORMAL_PROD_ENV}.`);
}

module.exports = { inFormalEnvironment, isFormalOrderRuntime, isFormalOrder, formalCloudFile, matchesFundDomain };
