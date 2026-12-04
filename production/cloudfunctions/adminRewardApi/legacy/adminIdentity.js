const tcb = require("@cloudbase/node-sdk");

const app = tcb.init({ env: tcb.SYMBOL_DEFAULT_ENV });
const auth = app.auth();

function text(value) { return value === undefined || value === null ? "" : String(value).trim(); }
function list(value) { return Array.isArray(value) ? value.map(text).filter(Boolean) : []; }

function getCurrentIdentity() {
  const info = auth.getUserInfo() || {};
  return { uid: text(info.uid), openId: text(info.openId) };
}

async function isAdmin(db) {
  const identity = getCurrentIdentity();
  const result = await Promise.all([
    db.collection("systemSettings").where({ key: "adminOpenids" }).limit(1).get(),
    db.collection("systemSettings").where({ key: "adminUids" }).limit(1).get()
  ]);
  return {
    identity,
    isAdmin: Boolean(identity.uid && list(result[1].data[0] && result[1].data[0].value).includes(identity.uid))
      || Boolean(identity.openId && list(result[0].data[0] && result[0].data[0].value).includes(identity.openId))
  };
}

module.exports = { isAdmin };
