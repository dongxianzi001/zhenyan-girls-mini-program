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
  return {
    uid: toText(uid),
    openId: toText(openId),
    appId: toText(appId),
    customUserId: toText(customUserId)
  };
}

async function getAdminLists(db) {
  const results = await Promise.all([
    db.collection("systemSettings").where({ key: "adminOpenids" }).limit(1).get(),
    db.collection("systemSettings").where({ key: "adminUids" }).limit(1).get()
  ]);

  return {
    openIds: toTextList(results[0].data[0] && results[0].data[0].value),
    uids: toTextList(results[1].data[0] && results[1].data[0].value)
  };
}

async function isAdmin(db) {
  const identity = getCurrentIdentity();
  const { openIds, uids } = await getAdminLists(db);
  const uidMatched = Boolean(identity.uid) && uids.includes(identity.uid);
  const openIdMatched = Boolean(identity.openId) && openIds.includes(identity.openId);

  console.log("[admin auth]", {
    hasUid: Boolean(identity.uid),
    uid: identity.uid ? String(identity.uid) : "",
    hasOpenId: Boolean(identity.openId),
    adminUidCount: uids.length,
    adminOpenidCount: openIds.length,
    uidMatched,
    openIdMatched
  });

  return {
    identity,
    isAdmin: uidMatched || openIdMatched
  };
}

module.exports = { getCurrentIdentity, isAdmin };
