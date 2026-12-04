const tcb = require("@cloudbase/node-sdk");

const app = tcb.init({ env: tcb.SYMBOL_DEFAULT_ENV });
const auth = app.auth();

function toText(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

function toTextList(value) {
  return Array.isArray(value) ? value.map(toText).filter(Boolean) : [];
}

function getCurrentIdentity() {
  const { uid, openId, appId, customUserId } = auth.getUserInfo() || {};
  return { uid: toText(uid), openId: toText(openId), appId: toText(appId), customUserId: toText(customUserId) };
}

async function isAdmin(db) {
  const identity = getCurrentIdentity();
  const results = await Promise.all([
    db.collection("systemSettings").where({ key: "adminOpenids" }).limit(1).get(),
    db.collection("systemSettings").where({ key: "adminUids" }).limit(1).get()
  ]);
  const openIds = toTextList(results[0].data[0] && results[0].data[0].value);
  const uids = toTextList(results[1].data[0] && results[1].data[0].value);
  return {
    identity,
    isAdmin: Boolean(identity.uid && uids.includes(identity.uid)) || Boolean(identity.openId && openIds.includes(identity.openId))
  };
}

module.exports = { isAdmin };
