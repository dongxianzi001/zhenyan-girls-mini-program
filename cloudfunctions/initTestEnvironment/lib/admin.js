const { environmentError } = require("./constants");

function text(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

function textList(value) {
  return Array.isArray(value) ? value.map(text).filter(Boolean) : [];
}

async function assertTestAdministrator(db, identity) {
  const current = identity || {};
  const [openidSetting, uidSetting] = await Promise.all([
    db.collection("systemSettings").where({ key: "adminOpenids" }).limit(1).get(),
    db.collection("systemSettings").where({ key: "adminUids" }).limit(1).get()
  ]);
  const openids = textList(openidSetting.data[0] && openidSetting.data[0].value);
  const uids = textList(uidSetting.data[0] && uidSetting.data[0].value);
  const authorized = (text(current.openId) && openids.includes(text(current.openId)))
    || (text(current.uid) && uids.includes(text(current.uid)));
  if (!authorized) {
    throw environmentError("ADMIN_REQUIRED", "Only an authorized TEST administrator may use this action");
  }
  return true;
}

module.exports = { assertTestAdministrator };
